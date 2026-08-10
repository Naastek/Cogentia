import { useEffect, useMemo, useState } from 'react';
import { Button, DataTable, FeedbackNotice, FormField, Input, Modal, Select, StatusBadge, Tabs, type Column } from '@ds';
import { appApiErrorMessage } from '../../app/feedbackAdapter';
import {
  createWarehouseShopMapping,
  deleteWarehouseShopMapping,
  listPlatformShops,
  listWarehouseShopMappings,
  type PlatformShopRecord,
  type WarehouseShopMappingRecord
} from '../../api/services/platformShops';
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
  runjia_chuzhou: ['原始单号', '仓库', '店铺', '商家编码', '货品编号', '货品名称', '规格名称', '货品数量', '货品成交总价', '收件人', '收货地区', '收货地址', '物流单号', '付款时间', '发货时间'],
  jingfa_chenzhou: ['序号', '店铺', '平台订单号', '客服备注', '付款时间', '发货时间', '买家实付', '快递单号', '收件人姓名', '收件人电话', '收件人省份', '收件人城市', '收件人区县', '收件人详细地址', '货品编号', '规格名称', '货品数量']
};

const settingsByTemplate: Record<WarehouseOutboundImportSettings['templateType'], WarehouseOutboundImportSettings> = {
  runjia_chuzhou: {
    templateType: 'runjia_chuzhou',
    sheetName: '原档',
    fields: {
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
  const [activeTab, setActiveTab] = useState<'shops' | 'fields'>('shops');
  const [shops, setShops] = useState<PlatformShopRecord[]>([]);
  const [shopMappings, setShopMappings] = useState<WarehouseShopMappingRecord[]>([]);
  const [shopMappingsLoading, setShopMappingsLoading] = useState(false);
  const [shopMappingSaving, setShopMappingSaving] = useState(false);
  const [shopMappingDeletingId, setShopMappingDeletingId] = useState<string | null>(null);
  const [selectedShopId, setSelectedShopId] = useState('');
  const [matchingCode, setMatchingCode] = useState('');
  const [shopMappingMessage, setShopMappingMessage] = useState<string | null>(null);

  useEffect(() => {
    const nextSettings = warehouse ? defaultSettings(warehouse) : null;
    setSettings(nextSettings);
    const presetColumns = new Set(nextSettings ? sourceColumnsByTemplate[nextSettings.templateType] : []);
    setKnownCustomColumns(nextSettings
      ? Object.values(nextSettings.fields).filter((column) => column && !presetColumns.has(column))
      : []);
    setCustomColumnName('');
    setMessage(null);
    setActiveTab('shops');
    setSelectedShopId('');
    setMatchingCode('');
    setShopMappingMessage(null);
    if (!warehouse) {
      setShops([]);
      setShopMappings([]);
      return;
    }
    let cancelled = false;
    setShopMappingsLoading(true);
    void Promise.all([listPlatformShops(), listWarehouseShopMappings(warehouse.id)])
      .then(([shopResponse, mappingResponse]) => {
        if (cancelled) return;
        const activeShops = shopResponse.data.filter((shop) => shop.status !== 'archived' && shop.status !== '已归档');
        setShops(activeShops);
        setShopMappings(mappingResponse.data);
        setSelectedShopId(activeShops[0]?.id ?? '');
      })
      .catch((error) => {
        if (!cancelled) setShopMappingMessage(appApiErrorMessage(error, '仓库店铺匹配加载失败，请稍后重试。'));
      })
      .finally(() => {
        if (!cancelled) setShopMappingsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [warehouse]);

  const shopOptions = useMemo(() => shops.map((shop) => ({
    label: `${shop.shop} · ${shop.platform || shop.channel}`,
    value: shop.id
  })), [shops]);

  const shopMappingColumns = useMemo<Column<WarehouseShopMappingRecord>[]>(() => [
    { key: 'matchingCode', title: '仓库店铺编码', sortable: true },
    { key: 'shop', title: '后台店铺', sortable: true },
    { key: 'shopCode', title: '店铺主编码', sortable: true },
    { key: 'platform', title: '平台', sortable: true },
    ...(canManage ? [{
      key: 'action',
      reorderable: false,
      title: '操作',
      width: 96,
      render: (mapping: WarehouseShopMappingRecord) => (
        <Button
          aria-label={`删除匹配编码 ${mapping.matchingCode}`}
          disabled={shopMappingDeletingId === mapping.id}
          onClick={() => void removeShopMapping(mapping)}
          variant="danger"
        >
          删除
        </Button>
      )
    } satisfies Column<WarehouseShopMappingRecord>] : [])
  ], [canManage, shopMappingDeletingId]);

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

  async function addShopMapping() {
    if (!warehouse || !selectedShopId || !matchingCode.trim()) return;
    setShopMappingSaving(true);
    setShopMappingMessage(null);
    try {
      const response = await createWarehouseShopMapping({
        warehouseId: warehouse.id,
        shopId: selectedShopId,
        matchingCode: matchingCode.trim()
      });
      setShopMappings((current) => [...current, response.data]);
      setMatchingCode('');
      setShopMappingMessage(`已将 ${response.data.matchingCode} 匹配到 ${response.data.shop}。`);
    } catch (error) {
      setShopMappingMessage(appApiErrorMessage(error, '店铺匹配编码保存失败，请稍后重试。'));
    } finally {
      setShopMappingSaving(false);
    }
  }

  async function removeShopMapping(mapping: WarehouseShopMappingRecord) {
    setShopMappingDeletingId(mapping.id);
    setShopMappingMessage(null);
    try {
      await deleteWarehouseShopMapping(mapping.id);
      setShopMappings((current) => current.filter((item) => item.id !== mapping.id));
      setShopMappingMessage(`已删除匹配编码 ${mapping.matchingCode}。`);
    } catch (error) {
      setShopMappingMessage(appApiErrorMessage(error, '店铺匹配编码删除失败，请稍后重试。'));
    } finally {
      setShopMappingDeletingId(null);
    }
  }

  return (
    <Modal
      closeOnBackdrop={!saving && !shopMappingSaving && !shopMappingDeletingId}
      closeOnEscape={!saving && !shopMappingSaving && !shopMappingDeletingId}
      description="维护该仓库的店铺匹配编码与导入字段；保存后，出库导入会按当前仓库的参数匹配。"
      onOpenChange={(open) => {
        if (!open && !saving && !shopMappingSaving && !shopMappingDeletingId) onClose();
      }}
      open={Boolean(warehouse)}
      size="workspace"
      title={warehouse ? `${warehouse.name} · 参数设置` : '仓库参数设置'}
    >
      {warehouse && settings ? (
        <div className="core-page__modal-shell core-page__warehouse-import-settings">
          <div className="core-page__modal-header">
            <div>
              <h2>{warehouse.name} · 参数设置</h2>
              <span className="ds-value ds-value--muted">店铺编码与导入字段按仓库独立生效。</span>
            </div>
            <div className="core-page__inline">
              <StatusBadge label={`${shopMappings.length} 个店铺编码`} status={shopMappings.length > 0 ? 'active' : 'pending'} size="sm" />
            </div>
          </div>
          <div className="core-page__modal-body ds-scrollarea">
            <Tabs
              active={activeTab}
              items={[
                { key: 'shops', label: '店铺匹配', count: shopMappings.length },
                { key: 'fields', label: '导入字段' }
              ]}
              onChange={(key) => setActiveTab(key as 'shops' | 'fields')}
            />
            {activeTab === 'shops' ? (
              <>
                <FeedbackNotice tone="info" title="仓库级匹配优先">
                  这里的编码只在 {warehouse.name} 的出库导入中生效；命中后会映射到所选后台店铺。
                </FeedbackNotice>
                {!shopMappingsLoading && !shopMappingMessage && shopOptions.length === 0 ? (
                  <FeedbackNotice tone="warning" title="还没有可用的后台店铺">
                    请先在销售运营中心的店铺管理中新增或启用店铺，再回到这里维护仓库店铺编码。
                  </FeedbackNotice>
                ) : null}
                {canManage ? (
                  <div className="core-page__write-grid">
                    <label className="core-page__write-field">
                      <span>后台店铺</span>
                      <Select
                        ariaLabel="后台店铺"
                        disabled={shopMappingsLoading || shopMappingSaving || shopOptions.length === 0}
                        onValueChange={setSelectedShopId}
                        options={shopOptions}
                        placeholder="选择后台店铺"
                        value={selectedShopId}
                      />
                    </label>
                    <FormField className="core-page__write-field" label="仓库店铺编码" required>
                      <Input
                        aria-label="仓库店铺编码"
                        disabled={shopMappingSaving || shopOptions.length === 0}
                        onChange={(event) => setMatchingCode(event.target.value)}
                        placeholder="填写仓库文件中的店铺编码"
                        value={matchingCode}
                      />
                    </FormField>
                    <div className="core-page__write-field">
                      <span aria-hidden="true">&nbsp;</span>
                      <Button
                        disabled={!selectedShopId || !matchingCode.trim()}
                        loading={shopMappingSaving}
                        loadingLabel="正在保存"
                        onClick={() => void addShopMapping()}
                        variant="primary"
                      >
                        新增匹配
                      </Button>
                    </div>
                  </div>
                ) : null}
                {shopMappingMessage ? <FeedbackNotice tone={shopMappingMessage.startsWith('已') ? 'success' : 'error'}>{shopMappingMessage}</FeedbackNotice> : null}
                {!canManage ? <FeedbackNotice tone="info">当前账号可查看参数，但没有仓库管理权限，不能修改。</FeedbackNotice> : null}
                <DataTable<WarehouseShopMappingRecord>
                  columns={shopMappingColumns}
                  density="compact"
                  emptyState={{
                    title: shopMappingsLoading ? '正在加载店铺匹配' : '暂无仓库店铺匹配',
                    description: shopMappingsLoading ? '正在读取当前仓库参数。' : '新增后，导入文件里的该编码会匹配到后台标准店铺。'
                  }}
                  loading={shopMappingsLoading}
                  preferenceKey="warehouse-settings.shop-mappings"
                  rowKey="id"
                  rows={shopMappings}
                  toolbar={{ densityToggle: true }}
                />
              </>
            ) : (
              <>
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
              </>
            )}
          </div>
          <div className="core-page__modal-footer">
            <Button disabled={saving || shopMappingSaving || Boolean(shopMappingDeletingId)} onClick={onClose} variant="secondary">关闭</Button>
            {canManage && activeTab === 'fields' ? (
              <Button disabled={Boolean(validationMessage)} loading={saving} loadingLabel="正在保存" onClick={() => void save()} variant="primary">
                保存导入设置
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
    </Modal>
  );
}
