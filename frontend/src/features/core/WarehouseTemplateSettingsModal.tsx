import { useEffect, useMemo, useRef, useState } from 'react';
import { FileUp } from 'lucide-react';
import { acknowledgement, Button, FeedbackNotice, Modal, notification, SegmentedControl, Select } from '@ds';
import { appApiErrorMessage } from '../../app/feedbackAdapter';
import {
  getWarehouseImportTemplateBinding,
  inspectImportTemplateFile,
  updateWarehouseImportTemplate,
  type ImportAmountGranularity,
  type ImportTemplateInspection,
  type ImportTemplateKind,
  type WarehouseImportTemplateBinding
} from '../../api/services/importTemplates';
import type { WarehouseRecord } from '../../api/services/inventory';

type FieldDefinition = {
  key: string;
  label: string;
  required: boolean;
  description: string;
};

const inventoryFields: FieldDefinition[] = [
  { key: 'goodsCode', label: '货品编号', required: true, description: '匹配货品中心的统一编号' },
  { key: 'goodsName', label: '货品名称', required: true, description: '用于导入预览和名称核对' },
  { key: 'quantity', label: '库存数量', required: true, description: '必须是非负整数' }
];

const requiredOutboundFields: FieldDefinition[] = [
  { key: 'sourceSubOrderNo', label: '明细子单号', required: true, description: '明细身份第二段' },
  { key: 'shopName', label: '店铺', required: true, description: '匹配店铺' },
  { key: 'skuCode', label: '货品编号', required: true, description: '匹配货品' },
  { key: 'quantity', label: '出库数量', required: true, description: '计算销量' },
  { key: 'orderNo', label: '订单号', required: true, description: '订单身份' },
  { key: 'expressNo', label: '快递单号', required: true, description: '包裹身份' },
  { key: 'shippedAt', label: '出库日期', required: true, description: '销售月份与月结' },
  { key: 'salesAmount', label: '销售金额', required: true, description: '计算销售额' }
];

const outboundIdentityFields: FieldDefinition[] = [
  { key: 'systemOrderNo', label: '系统单号', required: false, description: '新模板明细身份第一段，与 CK 单号二选一' },
  { key: 'sourceDocumentNo', label: 'CK 单号', required: false, description: '旧模板出库单身份，与系统单号二选一' }
];

const optionalOutboundFields: FieldDefinition[] = [
  { key: 'productName', label: '货品名称', required: false, description: '人工核对' },
  { key: 'paidAt', label: '付款日期', required: false, description: '销售时间核对' }
];
const outboundFields = [...outboundIdentityFields, ...requiredOutboundFields, ...optionalOutboundFields];

type RegionMappingMode = 'combined' | 'structured';

const amountGranularityOptions = [
  { label: '每一行都是独立金额', value: 'line' },
  { label: '同一订单/包裹只计算一次', value: 'package' }
];

function comparableFields(fields: Record<string, string>) {
  return Object.entries(fields)
    .filter(([, value]) => Boolean(value))
    .sort(([left], [right]) => left.localeCompare(right));
}

function titleForKind(kind: ImportTemplateKind) {
  return kind === 'inventory' ? '库存模板设置' : '出库模板设置';
}

export function WarehouseTemplateSettingsModal({
  canManage,
  kind,
  onClose,
  onSaved,
  warehouse
}: {
  canManage: boolean;
  kind: ImportTemplateKind;
  onClose: () => void;
  onSaved: (warehouse: WarehouseRecord) => void;
  warehouse: WarehouseRecord | null;
}) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [binding, setBinding] = useState<WarehouseImportTemplateBinding | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [persistentNotice, setPersistentNotice] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [inspection, setInspection] = useState<ImportTemplateInspection | null>(null);
  const [sheetName, setSheetName] = useState('');
  const [headerRow, setHeaderRow] = useState<number | undefined>();
  const [templateName, setTemplateName] = useState('');
  const [fields, setFields] = useState<Record<string, string>>({});
  const [amountGranularity, setAmountGranularity] = useState<ImportAmountGranularity | ''>('');
  const [regionMode, setRegionMode] = useState<RegionMappingMode>('combined');
  const [showOptionalFields, setShowOptionalFields] = useState(false);

  const definitions = kind === 'inventory' ? inventoryFields : outboundFields;
  const selectedSheet = inspection?.sheets.find((sheet) => sheet.name === sheetName);
  const selectedHeader = selectedSheet?.headerCandidates.find((candidate) => candidate.rowNo === headerRow);
  const fieldOptions = useMemo(() => {
    const columns = selectedHeader?.columns ?? [];
    const normalized = columns.map((column) => column.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase());
    return columns.flatMap((column, index) => normalized.filter((candidate) => candidate === normalized[index]).length === 1
      ? [{ label: column, value: column }]
      : []);
  }, [selectedHeader]);
  const effectiveFields = useMemo(() => {
    if (kind !== 'outbound') return fields;
    return regionMode === 'combined'
      ? { ...fields, shippingProvince: '', shippingCity: '', shippingDistrict: '' }
      : { ...fields, shippingAddress: '' };
  }, [fields, kind, regionMode]);
  const currentMappingRows = useMemo(() => {
    if (!binding) return [];
    const currentFields = binding.template.fields;
    const rows = definitions.flatMap((field) => {
      const sourceColumn = currentFields[field.key];
      return sourceColumn ? [{ key: field.key, label: field.label, sourceColumn }] : [];
    });
    if (kind === 'outbound') {
      if (currentFields.shippingAddress) {
        rows.push({ key: 'region', label: '地区识别', sourceColumn: `完整地址：${currentFields.shippingAddress}` });
      } else if (currentFields.shippingProvince || currentFields.shippingCity || currentFields.shippingDistrict) {
        rows.push({
          key: 'region',
          label: '地区识别',
          sourceColumn: [
            currentFields.shippingProvince ? `省：${currentFields.shippingProvince}` : '',
            currentFields.shippingCity ? `市：${currentFields.shippingCity}` : '',
            currentFields.shippingDistrict ? `区：${currentFields.shippingDistrict}` : ''
          ].filter(Boolean).join(' / ')
        });
      }
      if (binding.template.amountGranularity) {
        rows.push({
          key: 'amountGranularity',
          label: '金额口径',
          sourceColumn: binding.template.amountGranularity === 'package' ? '同一订单 / 包裹只计算一次' : '每一行独立计算'
        });
      }
    }
    return rows;
  }, [binding, definitions, kind]);
  const hasDraftChanges = useMemo(() => {
    if (!binding || !inspection || !selectedHeader) return !binding;
    const current = binding.template;
    return templateName.trim() !== current.name
      || inspection.sourceFilename !== current.sourceFilename
      || sheetName !== current.sheetName
      || selectedHeader.rowNo !== current.headerRow
      || JSON.stringify(selectedHeader.columns) !== JSON.stringify(current.columns)
      || JSON.stringify(comparableFields(effectiveFields)) !== JSON.stringify(comparableFields(current.fields))
      || (kind === 'outbound' ? amountGranularity : '') !== (current.amountGranularity ?? '');
  }, [amountGranularity, binding, effectiveFields, inspection, kind, selectedHeader, sheetName, templateName]);

  useEffect(() => {
    if (!warehouse) return;
    let cancelled = false;
    setLoading(true);
    setPersistentNotice(null);
    void getWarehouseImportTemplateBinding(warehouse.id, kind).then((bindingResponse) => {
      if (cancelled) return;
      setBinding(bindingResponse.data);
    }).catch((error) => {
      if (!cancelled) setPersistentNotice(appApiErrorMessage(error, '模板设置加载失败，请稍后重试。'));
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => { cancelled = true; };
  }, [kind, warehouse]);

  const createValidation = useMemo(() => {
    if (!creating) return null;
    if (!inspection || !selectedHeader) return '请先上传并读取空模板。';
    if (inspection.containsData) return '检测到表头下方存在业务数据，请上传只包含字段的空模板。';
    if (templateName.trim().length < 2) return '请填写至少两个字符的模板名称。';
    const missing = definitions.filter((field) => field.required && !fields[field.key]);
    if (missing.length > 0) return `请完成关键字段匹配：${missing.map((field) => field.label).join('、')}。`;
    if (kind === 'outbound' && !fields.systemOrderNo && !fields.sourceDocumentNo) {
      return '系统单号或 CK 单号至少选择一项。';
    }
    if (kind === 'outbound' && regionMode === 'combined' && !fields.shippingAddress) {
      return '请选择包含省、市、区的完整地址列。';
    }
    if (kind === 'outbound' && regionMode === 'structured' && !(fields.shippingProvince && fields.shippingCity && fields.shippingDistrict)) {
      return '请分别选择省、市、区三列。';
    }
    if (kind === 'outbound' && !amountGranularity) return '请选择销售金额口径。';
    const usedColumns = Object.values(effectiveFields).filter(Boolean);
    if (new Set(usedColumns).size !== usedColumns.length) return '同一个来源列不能对应多个系统字段。';
    return null;
  }, [amountGranularity, creating, definitions, effectiveFields, fields, inspection, kind, regionMode, selectedHeader, templateName]);

  function resetDraft() {
    setInspection(null);
    setSheetName('');
    setHeaderRow(undefined);
    setTemplateName('');
    setFields({});
    setAmountGranularity('');
    setRegionMode('combined');
    setShowOptionalFields(false);
    setPersistentNotice(null);
  }

  function startEditing() {
    setCreating(true);
    setPersistentNotice(null);
    if (!binding) {
      resetDraft();
      setCreating(true);
      return;
    }
    const template = binding.template;
    const currentFields = { ...template.fields };
    const currentColumns = template.columns?.length
      ? template.columns
      : Array.from(new Set(Object.values(currentFields).filter(Boolean)));
    setInspection({
      sourceFilename: template.sourceFilename,
      fingerprint: '',
      containsData: false,
      sheets: [{
        name: template.sheetName,
        headerCandidates: [{
          rowNo: template.headerRow,
          columns: currentColumns,
          recommendedFields: currentFields,
          ...(template.amountGranularity ? { recommendedAmountGranularity: template.amountGranularity } : {})
        }]
      }]
    });
    setSheetName(template.sheetName);
    setHeaderRow(template.headerRow);
    setTemplateName(template.name);
    setFields(currentFields);
    setAmountGranularity(template.amountGranularity ?? '');
    setRegionMode(currentFields.shippingProvince || currentFields.shippingCity || currentFields.shippingDistrict ? 'structured' : 'combined');
    setShowOptionalFields(optionalOutboundFields.some((field) => Boolean(currentFields[field.key])));
  }

  function applyCandidate(nextInspection: ImportTemplateInspection, nextSheetName: string, nextHeaderRow: number) {
    const candidate = nextInspection.sheets.find((sheet) => sheet.name === nextSheetName)?.headerCandidates.find((item) => item.rowNo === nextHeaderRow);
    setSheetName(nextSheetName);
    setHeaderRow(nextHeaderRow);
    const recommendedFields = candidate?.recommendedFields ?? {};
    setFields(recommendedFields);
    setRegionMode(recommendedFields.shippingProvince || recommendedFields.shippingCity || recommendedFields.shippingDistrict ? 'structured' : 'combined');
    setAmountGranularity(candidate?.recommendedAmountGranularity ?? '');
  }

  function changeRegionMode(nextMode: string) {
    setRegionMode(nextMode as RegionMappingMode);
  }

  function fieldMappingRows(items: FieldDefinition[]) {
    return <div className="core-page__field-mapping">
      <div className="core-page__field-mapping-head"><span>系统字段</span><span>表格中的列</span><span>用途</span></div>
      {items.map((field) => <div className="core-page__field-mapping-row" key={field.key}>
        <span className="core-page__field-mapping-label">{field.label}{field.required ? <em>必填</em> : <small>选填</small>}</span>
        <Select ariaLabel={`${field.label}对应的表格列`} onValueChange={(value) => setFields((current) => ({ ...current, [field.key]: value }))} options={[...(field.required ? [] : [{ label: '不读取', value: '' }]), ...fieldOptions]} placeholder="请选择" value={fields[field.key] ?? ''} />
        <span className="core-page__mapping-purpose">{field.description}</span>
      </div>)}
    </div>;
  }

  async function inspectFile(file: File) {
    setSaving(true);
    setPersistentNotice(null);
    try {
      const response = await inspectImportTemplateFile({ kind, file });
      const firstSheet = response.data.sheets.find((sheet) => sheet.headerCandidates.length > 0);
      const firstCandidate = firstSheet?.headerCandidates[0];
      if (!firstSheet || !firstCandidate) throw new Error('空模板中没有可识别的表头。');
      setInspection(response.data);
      setTemplateName(file.name.replace(/\.(csv|xlsx)$/i, ''));
      applyCandidate(response.data, firstSheet.name, firstCandidate.rowNo);
      if (response.data.containsData) {
        setPersistentNotice('检测到表头下方存在业务数据，请改用空模板。');
      } else {
        notification.info(`已读取 ${firstCandidate.columns.length} 个列名，多余列会保留但不会写入系统字段。`, {
          dedupeKey: `warehouse-template-inspected:${warehouse?.id ?? 'unknown'}:${kind}`
        });
      }
    }
    catch (error) {
      resetDraft();
      notification.error(appApiErrorMessage(error, '空模板读取失败，请确认文件格式正确并且只包含字段表头。'), {
        dedupeKey: `warehouse-template-inspect-error:${warehouse?.id ?? 'unknown'}:${kind}`
      });
    }
    finally {
      setSaving(false);
    }
  }

  async function saveTemplate() {
    if (!warehouse || !selectedHeader || createValidation) return;
    setSaving(true);
    setPersistentNotice(null);
    try {
      const response = await updateWarehouseImportTemplate(warehouse.id, kind, {
        expectedBindingVersion: binding?.bindingVersion ?? 0,
        name: templateName.trim(),
        sourceFilename: inspection?.sourceFilename ?? '',
        sheetName,
        headerRow: selectedHeader.rowNo,
        columns: selectedHeader.columns,
        fields: effectiveFields,
        ...(kind === 'outbound' && amountGranularity ? { amountGranularity } : {})
      });
      setBinding(response.data);
      setCreating(false);
      resetDraft();
      acknowledgement.success(`当前模板已更新为“${response.data.template.name} V${response.data.template.version}”；后续导入只使用这个版本。`, {
        dedupeKey: `warehouse-template-saved:${warehouse.id}:${kind}`,
        title: '模板已更新'
      });
      onSaved(warehouse);
    }
    catch (error) {
      acknowledgement.error(appApiErrorMessage(error, '模板保存失败，请检查字段匹配。'), {
        dedupeKey: `warehouse-template-save-error:${warehouse.id}:${kind}`,
        title: '模板未能保存'
      });
    }
    finally {
      setSaving(false);
    }
  }

  return (
    <Modal
        closeOnBackdrop={!saving}
        closeOnEscape={!saving}
        onOpenChange={(open) => !open && !saving && onClose()}
        open={Boolean(warehouse)}
        size={creating ? 'workspace' : 'md'}
        title={warehouse ? `${warehouse.name} · ${titleForKind(kind)}` : titleForKind(kind)}
      >
        {warehouse ? <div className="core-page__modal-shell core-page__warehouse-import-settings core-page__template-settings">
          <div className="core-page__modal-header">
            <div><h2>{kind === 'inventory' ? '库存默认模板' : '出库默认模板'}</h2></div>
            <span className="ds-value">{binding ? `当前 V${binding.template.version}` : '尚未设置'}</span>
          </div>
          <div className="core-page__modal-body ds-scrollarea">
            {persistentNotice ? <FeedbackNotice tone={/失败|存在业务数据|请/.test(persistentNotice) ? 'warning' : 'info'}>{persistentNotice}</FeedbackNotice> : null}
            <section className="core-page__template-section">
              <div className="core-page__template-section-header">
                <h3>当前模板</h3>
                {binding ? <span className="ds-value ds-value--muted">更新人：{binding.updatedBy}</span> : null}
              </div>
              <div className="core-page__template-card" aria-label={`${titleForKind(kind)}当前模板`}>
                <strong className="ds-value">{loading ? '正在加载' : binding ? binding.template.name : '尚未设置'}</strong>
                {binding ? <span className="ds-value ds-value--muted">V{binding.template.version} · {binding.template.sourceFilename}</span> : <span className="ds-value ds-value--muted">上传空模板后即可开始导入。</span>}
              </div>
              {binding ? <section aria-label="当前字段匹配" className="core-page__current-template-mapping">
                <div className="core-page__template-section-header">
                  <h4>当前字段匹配</h4>
                  <span className="ds-value ds-value--muted">{binding.template.sheetName} · 第 {binding.template.headerRow} 行</span>
                </div>
                <div className="core-page__current-template-mapping-grid">
                  <span className="core-page__current-template-mapping-head">系统字段</span>
                  <span className="core-page__current-template-mapping-head">文件列 / 口径</span>
                  {currentMappingRows.map((row) => <div className="core-page__current-template-mapping-row" key={row.key}>
                    <span>{row.label}</span>
                    <strong>{row.sourceColumn}</strong>
                  </div>)}
                </div>
              </section> : null}
              <div className="core-page__template-actions">
                <Button disabled={!canManage || saving} onClick={creating ? () => { setCreating(false); resetDraft(); } : startEditing} variant="secondary">{creating ? '取消编辑' : binding ? '编辑模板内容' : '上传模板'}</Button>
              </div>
            </section>
            {creating ? <section className="core-page__template-section">
              <div className="core-page__template-section-header"><h3>{binding ? '编辑当前模板' : '设置当前模板'}</h3>{binding ? <span>保存后生成 V{binding.template.version + 1}，当前版本保留</span> : null}</div>
              <input accept={kind === 'inventory' ? '.csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : '.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'} aria-label={`上传${titleForKind(kind)}空模板`} className="core-page__file-input" onChange={(event) => { const file = event.target.files?.[0]; if (file) void inspectFile(file); event.target.value = ''; }} ref={fileRef} type="file" />
              <Button leadingIcon={<FileUp aria-hidden size={16} />} loading={saving && !inspection} loadingLabel="正在读取" onClick={() => fileRef.current?.click()} variant="secondary">{binding ? '更换空模板' : '选择空模板'}</Button>
              {inspection && selectedHeader ? <div className="core-page__template-meta-grid">
                <label className="core-page__write-field"><span>模板名称</span><input aria-label="模板名称" className="ds-input" onChange={(event) => setTemplateName(event.target.value)} value={templateName} /></label>
                <label className="core-page__write-field"><span>工作表</span><Select ariaLabel="模板工作表" onValueChange={(value) => { const candidate = inspection.sheets.find((sheet) => sheet.name === value)?.headerCandidates[0]; if (candidate) applyCandidate(inspection, value, candidate.rowNo); }} options={inspection.sheets.filter((sheet) => sheet.headerCandidates.length > 0).map((sheet) => ({ label: sheet.name, value: sheet.name }))} value={sheetName} /></label>
                <label className="core-page__write-field"><span>表头行</span><Select ariaLabel="模板表头行" onValueChange={(value) => applyCandidate(inspection, sheetName, Number(value))} options={(selectedSheet?.headerCandidates ?? []).map((candidate) => ({ label: `第 ${candidate.rowNo} 行 · ${candidate.columns.slice(0, 3).join(' / ')}`, value: String(candidate.rowNo) }))} value={String(headerRow ?? '')} /></label>
              </div> : null}
              {selectedHeader && kind === 'inventory' ? fieldMappingRows(inventoryFields) : null}
              {selectedHeader && kind === 'outbound' ? <>
                <div className="core-page__template-subsection">
                  <div className="core-page__template-section-header"><h4>关键字段</h4><span>系统单号 / CK 单号二选一</span></div>
                  {fieldMappingRows([...outboundIdentityFields, ...requiredOutboundFields])}
                  <label className="core-page__write-field core-page__template-amount-field"><span>金额口径 <em>必填</em></span><Select ariaLabel="模板金额口径" onValueChange={(value) => setAmountGranularity(value as ImportAmountGranularity)} options={amountGranularityOptions} placeholder="请选择" value={amountGranularity} /></label>
                </div>
                <div className="core-page__template-subsection">
                  <div className="core-page__template-section-header"><h4>地区识别</h4><span>二选一 · 必填</span></div>
                  <SegmentedControl ariaLabel="地区识别方式" onValueChange={changeRegionMode} options={[{ label: '识别完整地址', value: 'combined' }, { label: '省 / 市 / 区分列', value: 'structured' }]} value={regionMode} />
                  {regionMode === 'combined' ? <div className="core-page__region-mapping-grid">
                    <label className="core-page__write-field"><span>完整地址列</span><Select ariaLabel="包含省市区的完整地址列" onValueChange={(value) => setFields((current) => ({ ...current, shippingAddress: value }))} options={fieldOptions} placeholder="请选择" value={fields.shippingAddress ?? ''} /></label>
                  </div> : <div className="core-page__region-mapping-grid core-page__region-mapping-grid--structured">
                    {[
                      ['shippingProvince', '省'],
                      ['shippingCity', '市'],
                      ['shippingDistrict', '区']
                    ].map(([key, label]) => <label className="core-page__write-field" key={key}><span>{label}</span><Select ariaLabel={`${label}对应的表格列`} onValueChange={(value) => setFields((current) => ({ ...current, [key]: value }))} options={fieldOptions} placeholder="请选择" value={fields[key] ?? ''} /></label>)}
                  </div>}
                </div>
                <div className="core-page__template-subsection">
                  <div className="core-page__template-section-header"><h4>选填字段</h4><Button onClick={() => setShowOptionalFields((current) => !current)} variant="ghost">{showOptionalFields ? '收起' : `显示 ${optionalOutboundFields.length} 项`}</Button></div>
                  {showOptionalFields ? fieldMappingRows(optionalOutboundFields) : null}
                </div>
              </> : null}
              {createValidation ? <FeedbackNotice tone="warning">{createValidation}</FeedbackNotice> : null}
              <div className="core-page__template-actions"><Button disabled={Boolean(createValidation) || !hasDraftChanges} loading={saving} loadingLabel="正在保存" onClick={() => void saveTemplate()} variant="primary">{binding ? `保存为 V${binding.template.version + 1}` : '设置当前模板'}</Button></div>
            </section> : null}
          </div>
          <div className="core-page__modal-footer"><Button disabled={saving} onClick={onClose} variant="secondary">关闭</Button></div>
        </div> : null}
    </Modal>
  );
}
