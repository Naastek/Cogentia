import { useEffect, useMemo, useRef, useState } from 'react';
import { FileUp, LockKeyhole } from 'lucide-react';
import { Button, ConfirmDialog, FeedbackNotice, Modal, Select, StatusBadge } from '@ds';
import { appApiErrorMessage } from '../../app/feedbackAdapter';
import {
  bindWarehouseImportTemplate,
  createImportTemplate,
  getWarehouseImportTemplateBinding,
  inspectImportTemplateFile,
  listImportTemplates,
  type ImportAmountGranularity,
  type ImportTemplateInspection,
  type ImportTemplateKind,
  type ImportTemplateRecord,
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

const outboundFields: FieldDefinition[] = [
  { key: 'sourceDocumentNo', label: '出库单号（CK）', required: true, description: '稳定识别一次仓库出库' },
  { key: 'sourceSubOrderNo', label: '子订单号', required: true, description: '与 CK、货品编号共同定位明细' },
  { key: 'shopName', label: '店铺', required: true, description: '匹配仓库级店铺规则' },
  { key: 'skuCode', label: '货品编号', required: true, description: '匹配货品中心的统一编号' },
  { key: 'productName', label: '货品名称', required: false, description: '辅助人工核对' },
  { key: 'quantity', label: '出库数量', required: true, description: '进入销量统计' },
  { key: 'orderNo', label: '订单号', required: true, description: '业务订单身份' },
  { key: 'expressNo', label: '快递单号', required: true, description: '包裹身份和金额去重依据' },
  { key: 'paidAt', label: '付款日期', required: false, description: '辅助销售时间核对' },
  { key: 'shippedAt', label: '出库日期', required: true, description: '决定出库期间和锁账范围' },
  { key: 'salesAmount', label: '销售金额', required: true, description: '按模板设置的金额口径读取' },
  { key: 'shippingAddress', label: '合并地域', required: false, description: '一个字段包含省、市、区时使用' },
  { key: 'shippingProvince', label: '收货省份', required: false, description: '地域分列时使用' },
  { key: 'shippingCity', label: '收货城市', required: false, description: '地域分列时使用' },
  { key: 'shippingDistrict', label: '收货区县', required: false, description: '地域分列时使用' }
];

const amountGranularityOptions = [
  { label: '每一行都是独立金额', value: 'line' },
  { label: '同一订单/包裹只计算一次', value: 'package' }
];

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
  const [templates, setTemplates] = useState<ImportTemplateRecord[]>([]);
  const [binding, setBinding] = useState<WarehouseImportTemplateBinding | null>(null);
  const [selectedTemplateId, setSelectedTemplateId] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [confirmBinding, setConfirmBinding] = useState(false);
  const [creating, setCreating] = useState(false);
  const [inspection, setInspection] = useState<ImportTemplateInspection | null>(null);
  const [sheetName, setSheetName] = useState('');
  const [headerRow, setHeaderRow] = useState<number | undefined>();
  const [templateName, setTemplateName] = useState('');
  const [fields, setFields] = useState<Record<string, string>>({});
  const [amountGranularity, setAmountGranularity] = useState<ImportAmountGranularity | ''>('');

  const definitions = kind === 'inventory' ? inventoryFields : outboundFields;
  const selectedSheet = inspection?.sheets.find((sheet) => sheet.name === sheetName);
  const selectedHeader = selectedSheet?.headerCandidates.find((candidate) => candidate.rowNo === headerRow);
  const fieldOptions = selectedHeader?.columns.map((column) => ({ label: column, value: column })) ?? [];

  useEffect(() => {
    if (!warehouse) return;
    let cancelled = false;
    setLoading(true);
    setMessage(null);
    void Promise.all([
      listImportTemplates(kind),
      getWarehouseImportTemplateBinding(warehouse.id, kind)
    ]).then(([templateResponse, bindingResponse]) => {
      if (cancelled) return;
      setTemplates(templateResponse.data);
      setBinding(bindingResponse.data);
      setSelectedTemplateId(bindingResponse.data?.templateId ?? '');
    }).catch((error) => {
      if (!cancelled) setMessage(appApiErrorMessage(error, '模板设置加载失败，请稍后重试。'));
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
    if (kind === 'outbound' && !fields.shippingAddress && !(fields.shippingProvince && fields.shippingCity)) {
      return '请匹配“合并地域”，或同时匹配“收货省份”和“收货城市”。';
    }
    if (kind === 'outbound' && !amountGranularity) return '请选择销售金额口径。';
    const usedColumns = Object.values(fields).filter(Boolean);
    if (new Set(usedColumns).size !== usedColumns.length) return '同一个来源列不能对应多个系统字段。';
    return null;
  }, [amountGranularity, creating, definitions, fields, inspection, kind, selectedHeader, templateName]);

  function resetDraft() {
    setInspection(null);
    setSheetName('');
    setHeaderRow(undefined);
    setTemplateName('');
    setFields({});
    setAmountGranularity('');
    setMessage(null);
  }

  function applyCandidate(nextInspection: ImportTemplateInspection, nextSheetName: string, nextHeaderRow: number) {
    const candidate = nextInspection.sheets.find((sheet) => sheet.name === nextSheetName)?.headerCandidates.find((item) => item.rowNo === nextHeaderRow);
    setSheetName(nextSheetName);
    setHeaderRow(nextHeaderRow);
    setFields(candidate?.recommendedFields ?? {});
    setAmountGranularity(candidate?.recommendedAmountGranularity ?? '');
  }

  async function inspectFile(file: File) {
    setSaving(true);
    setMessage('正在读取空模板表头...');
    try {
      const response = await inspectImportTemplateFile({ kind, file });
      const firstSheet = response.data.sheets.find((sheet) => sheet.headerCandidates.length > 0);
      const firstCandidate = firstSheet?.headerCandidates[0];
      if (!firstSheet || !firstCandidate) throw new Error('空模板中没有可识别的表头。');
      setInspection(response.data);
      setTemplateName(file.name.replace(/\.(csv|xlsx)$/i, ''));
      applyCandidate(response.data, firstSheet.name, firstCandidate.rowNo);
      setMessage(response.data.containsData ? '检测到表头下方存在业务数据，请改用空模板。' : `已读取 ${firstCandidate.columns.length} 个列名，多余列会保留但不会写入系统字段。`);
    }
    catch (error) {
      resetDraft();
      setMessage(appApiErrorMessage(error, '空模板读取失败，请确认文件格式正确并且只包含字段表头。'));
    }
    finally {
      setSaving(false);
    }
  }

  async function saveTemplate() {
    if (!selectedHeader || createValidation) return;
    setSaving(true);
    setMessage(null);
    try {
      const response = await createImportTemplate({
        name: templateName.trim(),
        kind,
        sourceFilename: inspection?.sourceFilename ?? '',
        sheetName,
        headerRow: selectedHeader.rowNo,
        columns: selectedHeader.columns,
        fields,
        ...(kind === 'outbound' && amountGranularity ? { amountGranularity } : {})
      });
      setTemplates((current) => [...current, response.data]);
      setSelectedTemplateId(response.data.id);
      setCreating(false);
      resetDraft();
      setMessage(`模板“${response.data.name} V${response.data.version}”已创建；请确认是否设为当前仓库默认模板。`);
    }
    catch (error) {
      setMessage(appApiErrorMessage(error, '模板保存失败，请检查字段匹配。'));
    }
    finally {
      setSaving(false);
    }
  }

  async function saveBinding() {
    if (!warehouse || !selectedTemplateId) return;
    setSaving(true);
    setMessage(null);
    try {
      const response = await bindWarehouseImportTemplate(warehouse.id, kind, {
        templateId: selectedTemplateId,
        expectedVersion: binding?.bindingVersion ?? 0
      });
      setBinding(response.data);
      setSelectedTemplateId(response.data.templateId);
      setConfirmBinding(false);
      setMessage(`默认模板已更新为“${response.data.template.name} V${response.data.template.version}”，后续导入将自动使用这套设置。`);
      onSaved(warehouse);
    }
    catch (error) {
      setMessage(appApiErrorMessage(error, '默认模板保存失败，请重新加载后再试。'));
    }
    finally {
      setSaving(false);
    }
  }

  return (
    <>
      <Modal
        closeOnBackdrop={!saving}
        closeOnEscape={!saving}
        description="每个仓库分别绑定库存和出库默认模板；模板记录来源列到系统字段的固定对应关系。"
        onOpenChange={(open) => !open && !saving && onClose()}
        open={Boolean(warehouse)}
        size="workspace"
        title={warehouse ? `${warehouse.name} · ${titleForKind(kind)}` : titleForKind(kind)}
      >
        {warehouse ? <div className="core-page__modal-shell">
          <div className="core-page__modal-header">
            <div><h2>{kind === 'inventory' ? '库存默认模板' : '出库默认模板'}</h2><span className="ds-value ds-value--muted">新增仓库只需配置模板，不需要修改程序。</span></div>
            <StatusBadge label={binding ? `已绑定 V${binding.template.version}` : '尚未绑定'} status={binding ? 'active' : 'pending'} size="sm" />
          </div>
          <div className="core-page__modal-body ds-scrollarea">
            {message ? <FeedbackNotice tone={/失败|存在业务数据|请/.test(message) ? 'warning' : 'info'}>{message}</FeedbackNotice> : null}
            <section className="core-page__detail-section">
              <div className="core-page__modal-header">
                <div><h3>仓库默认模板</h3><span className="ds-value ds-value--muted">更改默认值需要再次确认，不会改写历史导入记录。</span></div>
                {binding ? <StatusBadge label={`更新人：${binding.updatedBy}`} status="locked" size="sm" /> : null}
              </div>
              <label className="core-page__write-field"><span>默认模板</span><Select ariaLabel={`${titleForKind(kind)}默认模板`} disabled={!canManage || loading} loading={loading} loadingLabel="加载模板中" onValueChange={setSelectedTemplateId} options={templates.map((template) => ({ label: `${template.name} · V${template.version}`, value: template.id }))} placeholder="请选择模板" value={selectedTemplateId} /></label>
              <div className="core-page__modal-footer">
                <Button disabled={!canManage || saving} onClick={() => { setCreating((current) => !current); resetDraft(); }} variant="secondary">{creating ? '取消新建' : '上传空模板'}</Button>
                <Button disabled={!canManage || !selectedTemplateId || selectedTemplateId === binding?.templateId} leadingIcon={<LockKeyhole aria-hidden size={16} />} onClick={() => setConfirmBinding(true)} variant="primary">更改默认模板</Button>
              </div>
            </section>
            {creating ? <section className="core-page__detail-section">
              <div className="core-page__modal-header"><div><h3>创建模板</h3><span className="ds-value ds-value--muted">上传只有字段表头的空文件；多余列不会影响导入。</span></div></div>
              <input accept={kind === 'inventory' ? '.csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : '.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'} aria-label={`上传${titleForKind(kind)}空模板`} className="core-page__file-input" onChange={(event) => { const file = event.target.files?.[0]; if (file) void inspectFile(file); event.target.value = ''; }} ref={fileRef} type="file" />
              <Button leadingIcon={<FileUp aria-hidden size={16} />} loading={saving && !inspection} loadingLabel="正在读取" onClick={() => fileRef.current?.click()} variant="secondary">选择空模板</Button>
              {inspection && selectedHeader ? <div className="core-page__write-grid">
                <label className="core-page__write-field"><span>模板名称</span><input aria-label="模板名称" className="ds-input" onChange={(event) => setTemplateName(event.target.value)} value={templateName} /></label>
                <label className="core-page__write-field"><span>工作表</span><Select ariaLabel="模板工作表" onValueChange={(value) => { const candidate = inspection.sheets.find((sheet) => sheet.name === value)?.headerCandidates[0]; if (candidate) applyCandidate(inspection, value, candidate.rowNo); }} options={inspection.sheets.filter((sheet) => sheet.headerCandidates.length > 0).map((sheet) => ({ label: sheet.name, value: sheet.name }))} value={sheetName} /></label>
                <label className="core-page__write-field"><span>表头行</span><Select ariaLabel="模板表头行" onValueChange={(value) => applyCandidate(inspection, sheetName, Number(value))} options={(selectedSheet?.headerCandidates ?? []).map((candidate) => ({ label: `第 ${candidate.rowNo} 行 · ${candidate.columns.slice(0, 3).join(' / ')}`, value: String(candidate.rowNo) }))} value={String(headerRow ?? '')} /></label>
                {kind === 'outbound' ? <label className="core-page__write-field"><span>金额口径</span><Select ariaLabel="模板金额口径" onValueChange={(value) => setAmountGranularity(value as ImportAmountGranularity)} options={amountGranularityOptions} placeholder="请选择金额口径" value={amountGranularity} /></label> : null}
              </div> : null}
              {selectedHeader ? <div className="core-page__write-grid">
                {definitions.map((field) => <label className="core-page__write-field" key={field.key}><span>{field.label}{field.required ? ' *' : ''}</span><Select ariaLabel={`${field.label}对应列`} onValueChange={(value) => setFields((current) => ({ ...current, [field.key]: value }))} options={[...(field.required ? [] : [{ label: '不读取此列', value: '' }]), ...fieldOptions]} placeholder="请选择来源列" value={fields[field.key] ?? ''} /><small className="ds-value ds-value--muted">{field.description}</small></label>)}
              </div> : null}
              {createValidation ? <FeedbackNotice tone="warning">{createValidation}</FeedbackNotice> : null}
              <div className="core-page__modal-footer"><Button disabled={Boolean(createValidation)} loading={saving} loadingLabel="正在保存" onClick={() => void saveTemplate()} variant="primary">保存模板</Button></div>
            </section> : null}
          </div>
          <div className="core-page__modal-footer"><Button disabled={saving} onClick={onClose} variant="secondary">关闭</Button></div>
        </div> : null}
      </Modal>
      <ConfirmDialog
        confirmText="确认更改默认模板"
        description={`确认后，${warehouse?.name ?? '该仓库'}后续${kind === 'inventory' ? '库存' : '出库'}导入会自动使用所选模板；已经完成的历史导入不会变化。`}
        loading={saving}
        onCancel={() => setConfirmBinding(false)}
        onConfirm={() => void saveBinding()}
        open={confirmBinding}
        risk="normal"
        title="更改仓库默认模板"
      />
    </>
  );
}
