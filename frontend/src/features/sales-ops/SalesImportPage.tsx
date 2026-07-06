import { type ChangeEvent, type Dispatch, type FormEvent, type SetStateAction, useEffect, useMemo, useState } from 'react';
import { readSheet } from 'read-excel-file/browser';
import { CalendarClock, CheckCircle2, ClipboardPlus, FileUp, Warehouse } from 'lucide-react';
import { AppShell, DataTable, EmptyState, NoPermissionState, PageHeader, Select, StatusBadge } from '@ds';
import type { Column } from '@ds/components';
import { getRuntimePermissions, usePermission } from '@lib/permission';
import { apiPost } from '../../api/client';
import { appNavCenters } from '../../app/routes';
import './SalesImportPage.css';

export type SalesImportRow = Record<string, string | number | boolean | null>;

type SalesImportRoute = {
  title?: string;
  centerId?: string;
  pageId?: string;
};

export interface SalesImportPageProps {
  route?: SalesImportRoute;
  importedRows?: SalesImportRow[];
  onImportedRowsChange?: Dispatch<SetStateAction<SalesImportRow[]>>;
}

interface SalesImportPreview {
  batchId: string;
  status: string;
  rows: Array<Record<string, unknown>>;
  fieldMapping: Array<Record<string, unknown>>;
  validationErrors: Array<{ rowNo: number; field: string; message: string }>;
}

interface PreviewTableRow extends Record<string, unknown> {
  id: string;
  rowNo: number;
  orderNo: string;
  salesUnitCode: string;
  ownerUser: string;
  amount: number;
  quantity: number;
  status: string;
}

interface FieldMappingTableRow extends Record<string, unknown> {
  id: string;
  sourceField: string;
  targetField: string;
  required: string;
}

interface ValidationTableRow extends Record<string, unknown> {
  id: string;
  rowNo: number;
  field: string;
  message: string;
}

type ManualOrderForm = {
  orderNo: string;
  platform: string;
  shop: string;
  salesUnitCode: string;
  ownerUser: string;
  amount: string;
  quantity: string;
  refundAmount: string;
  returnQuantity: string;
  settlementMonth: string;
  orderDate: string;
};

const platformOptions = [
  {
    label: '抖音店铺',
    value: 'douyin_shop',
    apiPlatform: '抖音',
    codeField: 'platform_sku',
    cadence: '每日/每周上传订单明细',
    sampleCsv: 'order_no,platform_sku,amount,quantity,ownerUser\nDY-001,SKU-CP-BOX,58,1,U-EC-01 / 陈君权'
  },
  {
    label: '小红书',
    value: 'xiaohongshu',
    apiPlatform: '小红书',
    codeField: 'item_code',
    cadence: '按结算周期上传店铺销售表',
    sampleCsv: 'order_no,item_code,amount,quantity,owner_user\nXHS-018,SKU-HMR-BOX,129,1,U-SALE-02 / 周舟'
  },
  {
    label: '天猫',
    value: 'tmall',
    apiPlatform: '天猫',
    codeField: 'outer_id',
    cadence: '按平台账期上传交易明细',
    sampleCsv: 'order_no,outer_id,amount,quantity,负责人\nTM-6101,SKU-HSJ-JAR,39.9,1,U-SALE-03 / 林澈'
  },
  {
    label: '京东店铺',
    value: 'jd',
    apiPlatform: '京东',
    codeField: 'sku_id',
    cadence: '按月上传店铺订单与退款表',
    sampleCsv: 'order_no,sku_id,amount,quantity,ownerUser\nJD-9001,SKU-CP-BOX,58,1,U-EC-01 / 陈君权'
  }
];

const salesImportCenterId = appNavCenters.find((center) => center.pages?.some((page) => page.id === 'sales-import'))?.id ?? 'sales';

const defaultManualForm: ManualOrderForm = {
  orderNo: '',
  platform: platformOptions[0]?.value ?? 'douyin_shop',
  shop: '',
  salesUnitCode: '',
  ownerUser: '',
  amount: '',
  quantity: '1',
  refundAmount: '0',
  returnQuantity: '0',
  settlementMonth: '',
  orderDate: ''
};

const previewColumns: Array<Column<PreviewTableRow>> = [
  { key: 'rowNo', sortable: true, title: '行号', type: 'quantity', width: 88 },
  { key: 'orderNo', sortable: true, title: '订单号' },
  { key: 'salesUnitCode', sortable: true, title: '平台 SKU / 销售单元' },
  { key: 'ownerUser', sortable: true, title: '自动解析负责人', render: (row) => String(row.ownerUser || '未识别') },
  { key: 'amount', sortable: true, title: '销售金额', type: 'money' },
  { key: 'quantity', sortable: true, title: '数量', type: 'quantity' },
  { key: 'status', sortable: true, title: '状态', type: 'status', width: 112 }
];

const fieldMappingColumns: Array<Column<FieldMappingTableRow>> = [
  { key: 'sourceField', sortable: true, title: '来源字段' },
  { key: 'targetField', sortable: true, title: '系统字段' },
  { key: 'required', sortable: true, title: '必填' }
];

const validationColumns: Array<Column<ValidationTableRow>> = [
  { key: 'rowNo', sortable: true, title: '行号', type: 'quantity', width: 88 },
  { key: 'field', sortable: true, title: '字段' },
  { key: 'message', sortable: true, title: '异常' }
];

function compactText(value: unknown) {
  if (value === undefined || value === null) {
    return '';
  }
  return String(value).trim();
}

function firstText(row: Record<string, unknown>, keys: string[]) {
  for (const key of keys) {
    const value = compactText(row[key]);
    if (value) {
      return value;
    }
  }
  return '';
}

function parseCsvRows(rawCsv: string) {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let index = 0; index < rawCsv.length; index += 1) {
    const char = rawCsv[index];
    if (char === '"') {
      if (inQuotes && rawCsv[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (char === ',' && !inQuotes) {
      row.push(cell);
      cell = '';
    } else if ((char === '\n' || char === '\r') && !inQuotes) {
      row.push(cell);
      if (row.some((item) => item.trim() !== '')) {
        rows.push(row);
      }
      row = [];
      cell = '';
      if (char === '\r' && rawCsv[index + 1] === '\n') {
        index += 1;
      }
    } else {
      cell += char;
    }
  }

  row.push(cell);
  if (row.some((item) => item.trim() !== '')) {
    rows.push(row);
  }

  return rows;
}

function preparePreviewCsv(rawCsv: string, codeField: string, platformLabel: string) {
  const parsedRows = parseCsvRows(rawCsv).map((row) => row.map((cell) => cell.trim()));
  if (parsedRows.length === 0) {
    return rawCsv.trim();
  }

  const headers = parsedRows[0] ?? [];
  const rows = parsedRows.slice(1).map((row) => [...row]);
  const normalizedHeaders = [...headers];
  const salesUnitIndex = headers.indexOf('sales_unit_code');
  const platformCodeIndex = headers.indexOf(codeField);

  if (salesUnitIndex === -1 && platformCodeIndex >= 0) {
    normalizedHeaders[platformCodeIndex] = 'sales_unit_code';
  }

  if (!headers.includes('platform')) {
    normalizedHeaders.push('platform');
    rows.forEach((row) => row.push(platformLabel));
  }

  return [normalizedHeaders, ...rows].map((row) => row.map(csvCell).join(',')).join('\n');
}

function csvCell(value: unknown) {
  const text = value === undefined || value === null ? '' : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function worksheetRowsToCsv(rows: unknown[][]) {
  return rows.map((row) => row.map(csvCell).join(',')).join('\n').trim();
}

function isExcelFile(file: File) {
  return /\.(xlsx|xls)$/i.test(file.name) || file.type.includes('spreadsheet') || file.type.includes('excel');
}

function numberValue(value: unknown) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function previewOwner(row: Record<string, unknown>) {
  return firstText(row, ['ownerUser', 'owner_user', '负责人', 'owner', 'ownerName']) || '未识别';
}

function normalizePreviewRows(preview: SalesImportPreview | null, codeField: string): PreviewTableRow[] {
  if (!preview) {
    return [];
  }
  const errorRows = new Set(preview.validationErrors.map((error) => error.rowNo));
  return preview.rows.map((row, index) => {
    const rowNo = numberValue(row.rowNo ?? row.row_no ?? index + 1);
    return {
      id: `${preview.batchId}-${rowNo}-${index}`,
      rowNo,
      orderNo: firstText(row, ['orderNo', 'order_no', '订单号']) || '未识别',
      salesUnitCode: firstText(row, [codeField, 'salesUnitCode', 'sales_unit_code', 'sku', 'SKU']) || '未识别',
      ownerUser: previewOwner(row),
      amount: numberValue(row.amount ?? row.salesAmount ?? row['销售金额']),
      quantity: numberValue(row.quantity ?? row.qty ?? row['数量']),
      status: errorRows.has(rowNo) ? '数据冲突' : '待确认'
    };
  });
}

function normalizeFieldMappingRows(preview: SalesImportPreview | null): FieldMappingTableRow[] {
  return (preview?.fieldMapping ?? []).map((row, index) => ({
    id: `field-${index}`,
    sourceField: firstText(row, ['sourceField', 'source_field', 'source', '来源字段']) || '未识别',
    targetField: firstText(row, ['targetField', 'target_field', 'target', '系统字段']) || '未识别',
    required: row.required ? '是' : '否'
  }));
}

function normalizeValidationRows(preview: SalesImportPreview | null): ValidationTableRow[] {
  return (preview?.validationErrors ?? []).map((row, index) => ({
    id: `validation-${row.rowNo}-${row.field}-${index}`,
    rowNo: row.rowNo,
    field: row.field,
    message: row.message
  }));
}

function mergeImportedRows(nextRows: SalesImportRow[], previousRows: SalesImportRow[]) {
  const merged = new Map<string, SalesImportRow>();
  [...nextRows, ...previousRows].forEach((row, index) => {
    merged.set(String(row.id ?? row.orderNo ?? `sales-import-row-${index}`), row);
  });
  return Array.from(merged.values());
}

function nonNegativeNumber(value: string) {
  if (!value.trim()) {
    return false;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0;
}

function optionalNonNegativeNumber(value: string) {
  if (!value.trim()) {
    return true;
  }
  return nonNegativeNumber(value);
}

function platformApiLabel(value: string) {
  return platformOptions.find((option) => option.value === value)?.apiPlatform ?? value.trim();
}

function manualOrderPayload(form: ManualOrderForm) {
  return {
    orderNo: form.orderNo.trim(),
    platform: platformApiLabel(form.platform),
    shop: form.shop.trim(),
    salesUnitCode: form.salesUnitCode.trim(),
    ownerUser: form.ownerUser.trim(),
    amount: Number(form.amount),
    quantity: Number(form.quantity),
    refundAmount: form.refundAmount.trim() ? Number(form.refundAmount) : 0,
    returnQuantity: form.returnQuantity.trim() ? Number(form.returnQuantity) : 0,
    settlementMonth: form.settlementMonth,
    orderDate: form.orderDate
  };
}

function Section({
  title,
  description,
  action,
  children
}: {
  title: string;
  description?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="sales-import-page__panel">
      <div className="sales-import-page__section-header">
        <div>
          <h2>{title}</h2>
          {description ? <p>{description}</p> : null}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

function Field({
  label,
  children
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="sales-import-page__field">
      <span>{label}</span>
      {children}
    </label>
  );
}

export function SalesImportPage({ route, importedRows: controlledImportedRows, onImportedRowsChange }: SalesImportPageProps) {
  const canImport = usePermission('sales.import');
  const [platform, setPlatform] = useState(platformOptions[0]?.value ?? 'douyin_shop');
  const selectedPlatform = platformOptions.find((option) => option.value === platform) ?? platformOptions[0];
  const [settlementMonth, setSettlementMonth] = useState('');
  const [csv, setCsv] = useState(selectedPlatform?.sampleCsv ?? '');
  const [preview, setPreview] = useState<SalesImportPreview | null>(null);
  const [uploadMessage, setUploadMessage] = useState<string | null>(null);
  const [manualForm, setManualForm] = useState<ManualOrderForm>(defaultManualForm);
  const [manualMessage, setManualMessage] = useState<string | null>(null);
  const importedRowsControlled = Boolean(onImportedRowsChange);
  const [localImportedRows, setLocalImportedRows] = useState<SalesImportRow[]>(() => controlledImportedRows ?? []);
  const importedRows = importedRowsControlled ? controlledImportedRows ?? [] : localImportedRows;
  const setImportedRows = onImportedRowsChange ?? setLocalImportedRows;
  const previewRows = useMemo(() => normalizePreviewRows(preview, selectedPlatform?.codeField ?? 'platform_sku'), [preview, selectedPlatform]);
  const fieldMappingRows = useMemo(() => normalizeFieldMappingRows(preview), [preview]);
  const validationRows = useMemo(() => normalizeValidationRows(preview), [preview]);
  const hasValidationErrors = validationRows.length > 0;
  const permissions = getRuntimePermissions();

  useEffect(() => {
    if (!importedRowsControlled && controlledImportedRows) {
      setLocalImportedRows(controlledImportedRows);
    }
  }, [controlledImportedRows, importedRowsControlled]);

  function changePlatform(nextPlatform: string) {
    const next = platformOptions.find((option) => option.value === nextPlatform) ?? platformOptions[0];
    setPlatform(next.value);
    setCsv(next.sampleCsv);
    setPreview(null);
    setUploadMessage(null);
    setManualForm((current) => ({ ...current, platform: next.value }));
  }

  async function importFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }
    try {
      const content = isExcelFile(file) ? worksheetRowsToCsv((await readSheet(file)) as unknown[][]) : await file.text();
      setCsv(content);
      setPreview(null);
      setUploadMessage(`已读取文件：${file.name}`);
    } catch {
      setUploadMessage('文件读取失败，请确认上传的是平台导出的 Excel 或 CSV。');
    }
  }

  async function runPreview() {
    const trimmedCsv = csv.trim();
    if (!trimmedCsv) {
      setUploadMessage('请先粘贴销售 CSV 或选择平台导出的文件。');
      return;
    }
    const body: Record<string, unknown> = {
      csv: preparePreviewCsv(trimmedCsv, selectedPlatform?.codeField ?? 'sales_unit_code', selectedPlatform?.apiPlatform ?? selectedPlatform?.label ?? platform)
    };
    if (settlementMonth) {
      body.settlementMonth = settlementMonth;
    }
    setUploadMessage(`正在解析${selectedPlatform?.label ?? '平台'}销售数据...`);
    try {
      const response = await apiPost<SalesImportPreview>('/sales-import/preview', body);
      setPreview(response.data);
      setUploadMessage(`已生成预览：${response.data.rows.length} 行，批次号仅用于确认核对。`);
    } catch (error) {
      setUploadMessage(error instanceof Error ? error.message : '导入预览失败，请检查权限或文件格式。');
    }
  }

  async function runConfirm() {
    if (!preview) {
      return;
    }
    if (hasValidationErrors) {
      setUploadMessage('当前预览存在校验异常，处理后才能确认入账。');
      return;
    }
    setUploadMessage('正在确认销售导入批次...');
    try {
      await apiPost<Record<string, unknown>>('/sales-import/confirm', { batchId: preview.batchId });
      const nextImportedRows: SalesImportRow[] = previewRows.map((row) => ({
        id: `SR-${row.id}`,
        importedAt: '本次导入',
        platform: selectedPlatform?.label ?? platform,
        orderNo: row.orderNo,
        externalCode: row.salesUnitCode,
        salesUnit: row.salesUnitCode,
        ownerUser: row.ownerUser,
        quantity: row.quantity,
        paidAmount: row.amount,
        status: '已确认'
      }));
      setImportedRows((previousRows) => mergeImportedRows(nextImportedRows, previousRows));
      setUploadMessage(`导入批次已确认入账：${nextImportedRows.length} 行进入销售订单。`);
    } catch (error) {
      setUploadMessage(error instanceof Error ? error.message : '确认导入失败，请检查权限或批次状态。');
    }
  }

  function updateManualField(field: keyof ManualOrderForm, value: string) {
    setManualForm((current) => ({ ...current, [field]: value }));
  }

  function validateManualForm() {
    const requiredFields: Array<[keyof ManualOrderForm, string]> = [
      ['orderNo', '订单号'],
      ['platform', '平台'],
      ['shop', '店铺'],
      ['salesUnitCode', '销售 SKU'],
      ['ownerUser', '负责人'],
      ['amount', '销售金额'],
      ['quantity', '销售数量'],
      ['settlementMonth', '结算月份'],
      ['orderDate', '订单日期']
    ];
    const missingFields = requiredFields.filter(([field]) => !manualForm[field].trim()).map(([, label]) => label);
    if (missingFields.length > 0) {
      return `请补全：${missingFields.join('、')}。`;
    }
    if (!nonNegativeNumber(manualForm.amount) || !nonNegativeNumber(manualForm.quantity)) {
      return '销售金额和销售数量必须为非负数字。';
    }
    if (!optionalNonNegativeNumber(manualForm.refundAmount) || !optionalNonNegativeNumber(manualForm.returnQuantity)) {
      return '退款金额和退货数量必须为非负数字。';
    }
    return null;
  }

  async function submitManualOrder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const validationMessage = validateManualForm();
    if (validationMessage) {
      setManualMessage(validationMessage);
      return;
    }
    setManualMessage('正在提交手工单...');
    try {
      await apiPost<Record<string, unknown>>('/sales-orders', { orders: [manualOrderPayload(manualForm)] });
      setManualMessage('手工单已提交，后端校验通过后进入销售订单。');
      setManualForm((current) => ({
        ...defaultManualForm,
        platform: current.platform,
        settlementMonth: current.settlementMonth,
        orderDate: current.orderDate
      }));
    } catch (error) {
      setManualMessage(error instanceof Error ? error.message : '手工单提交失败，请检查权限或字段格式。');
    }
  }

  const content = canImport ? (
    <div className="sales-import-page">
      <PageHeader
        description="按店铺定期上传销售订单，支持 Excel/CSV、粘贴数据和手工单补录。"
        meta={
          <div className="sales-import-page__header-meta">
            <StatusBadge label="sales.import" status="启用" size="sm" />
            <span>已暂存导入行：{importedRows.length}</span>
          </div>
        }
        title={route?.title ?? '销售导入'}
      />

      <Section
        action={<StatusBadge label="定期上传" status="待确认" />}
        description="每个店铺使用固定入口上传销售表，先选店铺和账期，再上传 Excel/CSV 或粘贴 CSV 生成预览。批次号只在预览后作为辅助核对信息。"
        title="店铺定期上传入口"
      >
        <div className="sales-import-page__entry-grid" aria-label="店铺定期上传入口">
          {platformOptions.map((option) => (
            <button
              aria-pressed={option.value === platform}
              className="sales-import-page__entry-card"
              data-active={option.value === platform}
              key={option.value}
              onClick={() => changePlatform(option.value)}
              type="button"
            >
              <CalendarClock aria-hidden size={18} />
              <span className="sales-import-page__eyebrow">定期上传入口</span>
              <strong>{option.label}</strong>
              <span>{option.cadence}</span>
              <span>识别字段：{option.codeField}</span>
            </button>
          ))}
        </div>
        <div className="sales-import-page__upload-grid">
          <div className="sales-import-page__upload-main">
            <div className="sales-import-page__form-grid sales-import-page__form-grid--three">
              <Field label="定期上传店铺">
                <Select ariaLabel="定期上传店铺" onValueChange={changePlatform} options={platformOptions} value={platform} />
              </Field>
              <Field label="结算月份">
                <input className="ds-input" onChange={(event) => setSettlementMonth(event.target.value)} type="month" value={settlementMonth} />
              </Field>
              <div className="sales-import-page__template-card">
                <span className="sales-import-page__eyebrow">店铺上传路径</span>
                <strong>{selectedPlatform?.label}</strong>
                <span>{selectedPlatform?.cadence}</span>
                <span>SKU 字段：{selectedPlatform?.codeField}</span>
              </div>
            </div>
            <Field label="销售 CSV / 粘贴数据">
              <textarea className="ds-input sales-import-page__textarea" onChange={(event) => setCsv(event.target.value)} value={csv} />
            </Field>
            <div className="sales-import-page__actions">
              <label className="ds-button sales-import-page__file-button">
                <FileUp aria-hidden size={16} />
                <span>选择 Excel / CSV 文件</span>
                <input accept=".xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv,text/plain" onChange={importFile} type="file" />
              </label>
              <button className="ds-button ds-button--primary" onClick={runPreview} type="button">
                <FileUp aria-hidden size={16} />
                <span>生成预览</span>
              </button>
              <button className="ds-button" disabled={!preview || hasValidationErrors} onClick={runConfirm} type="button">
                <CheckCircle2 aria-hidden size={16} />
                <span>确认入账</span>
              </button>
              {uploadMessage ? (
                <span aria-live="polite" className="sales-import-page__message" role="status">
                  {uploadMessage}
                </span>
              ) : null}
            </div>
          </div>
        </div>

        {preview ? (
          <div className="sales-import-page__preview-stack">
            <div className="sales-import-page__batch-strip" aria-label="预览批次辅助信息">
              <span className="sales-import-page__eyebrow">辅助信息</span>
              <strong>{preview.batchId}</strong>
              <StatusBadge label={preview.status} status={hasValidationErrors ? '数据冲突' : preview.status} size="sm" />
              <span>{preview.rows.length} 行预览</span>
              <span>{preview.validationErrors.length} 条校验异常</span>
            </div>
            <DataTable
              columns={previewColumns}
              density="compact"
              emptyState={{ title: '暂无预览行', description: '当前批次没有返回可预览的数据。' }}
              rowKey="id"
              rows={previewRows}
              toolbar={{ densityToggle: true }}
            />
            {fieldMappingRows.length > 0 ? (
              <DataTable
                columns={fieldMappingColumns}
                density="compact"
                emptyState={{ title: '暂无字段映射' }}
                rowKey="id"
                rows={fieldMappingRows}
                toolbar={{ densityToggle: true }}
              />
            ) : null}
            {validationRows.length > 0 ? (
              <DataTable
                columns={validationColumns}
                density="compact"
                emptyState={{ title: '暂无校验异常' }}
                rowKey="id"
                rows={validationRows}
                toolbar={{ densityToggle: true }}
              />
            ) : null}
          </div>
        ) : (
          <EmptyState description="平台、账期和 CSV 准备好后生成预览，确认前不会写入销售订单。" title="等待生成导入预览" />
        )}
      </Section>

      <Section
        action={<StatusBadge label="补录" status="待确认" />}
        description="用于平台漏单、线下补录或单笔纠错。前端只做基础体验校验，最终写入仍由后端校验和权限控制。"
        title="手工单上传"
      >
        <form className="sales-import-page__manual-form" onSubmit={submitManualOrder}>
          <div className="sales-import-page__form-grid">
            <Field label="手工单订单号">
              <input className="ds-input" onChange={(event) => updateManualField('orderNo', event.target.value)} value={manualForm.orderNo} />
            </Field>
            <Field label="手工单平台">
              <Select ariaLabel="手工单平台" onValueChange={(nextValue) => updateManualField('platform', nextValue)} options={platformOptions} value={manualForm.platform} />
            </Field>
            <Field label="店铺">
              <input className="ds-input" onChange={(event) => updateManualField('shop', event.target.value)} value={manualForm.shop} />
            </Field>
            <Field label="销售 SKU">
              <input className="ds-input" onChange={(event) => updateManualField('salesUnitCode', event.target.value)} value={manualForm.salesUnitCode} />
            </Field>
            <Field label="负责人">
              <input className="ds-input" onChange={(event) => updateManualField('ownerUser', event.target.value)} value={manualForm.ownerUser} />
            </Field>
            <Field label="销售金额">
              <input className="ds-input" min="0" onChange={(event) => updateManualField('amount', event.target.value)} step="0.01" type="number" value={manualForm.amount} />
            </Field>
            <Field label="销售数量">
              <input className="ds-input" min="0" onChange={(event) => updateManualField('quantity', event.target.value)} step="1" type="number" value={manualForm.quantity} />
            </Field>
            <Field label="退款金额">
              <input className="ds-input" min="0" onChange={(event) => updateManualField('refundAmount', event.target.value)} step="0.01" type="number" value={manualForm.refundAmount} />
            </Field>
            <Field label="退货数量">
              <input className="ds-input" min="0" onChange={(event) => updateManualField('returnQuantity', event.target.value)} step="1" type="number" value={manualForm.returnQuantity} />
            </Field>
            <Field label="手工单结算月份">
              <input className="ds-input" onChange={(event) => updateManualField('settlementMonth', event.target.value)} type="month" value={manualForm.settlementMonth} />
            </Field>
            <Field label="订单日期">
              <input className="ds-input" onChange={(event) => updateManualField('orderDate', event.target.value)} type="date" value={manualForm.orderDate} />
            </Field>
          </div>
          <div className="sales-import-page__actions">
            <button className="ds-button ds-button--primary" type="submit">
              <ClipboardPlus aria-hidden size={16} />
              <span>上传手工单</span>
            </button>
            {manualMessage ? (
              <span aria-live="polite" className="sales-import-page__message" role="status">
                {manualMessage}
              </span>
            ) : null}
          </div>
        </form>
      </Section>

      <Section
        action={
          <div className="sales-import-page__status-group">
            <StatusBadge label="规划中" status="待确认" />
            <StatusBadge label="进行中" status="测试中" />
          </div>
        }
        description="后续会把平台订单与仓库出库单做自动匹配；当前页面不调用任何出库匹配接口。"
        title="仓库出库匹配"
      >
        <div className="sales-import-page__planned">
          <Warehouse aria-hidden size={28} />
          <div>
            <strong>敬请期待</strong>
            <p>将支持按平台订单号、SKU、仓库出库单和时间窗口进行匹配复核。</p>
          </div>
          <button className="ds-button" disabled type="button">
            出库匹配暂不可用
          </button>
        </div>
      </Section>
    </div>
  ) : (
    <div className="sales-import-page sales-import-page--empty">
      <NoPermissionState description="当前角色不能上传或确认销售导入" requiredPermission="sales.import" />
    </div>
  );

  return (
    <AppShell
      activeCenter={route?.centerId ?? salesImportCenterId}
      activePage={route?.pageId ?? 'sales-import'}
      navModel={appNavCenters}
      permissions={permissions}
    >
      {content}
    </AppShell>
  );
}
