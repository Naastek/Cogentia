import { useEffect, useMemo, useRef, useState } from 'react';
import readExcelFile from 'read-excel-file/browser';
import { FileUp, LockKeyhole, PencilLine, Plus, UnlockKeyhole } from 'lucide-react';
import {
  Button,
  Checkbox,
  ConfirmDialog,
  DataTable,
  DatePicker,
  FeedbackNotice,
  Modal,
  Select,
  StatusBadge,
  type Column
} from '@ds';
import {
  getWarehouseImportTemplateBinding,
  inspectImportTemplateFile,
  listImportTemplates,
  type ImportTemplateRecord,
  type WarehouseImportTemplateBinding
} from '../../api/services/importTemplates';
import {
  confirmGoodsInventorySnapshot,
  previewGoodsInventorySnapshot,
  type GoodsInventorySnapshotRecord,
  type WarehouseInventoryImportSettings,
  type WarehouseRecord
} from '../../api/services/inventory';
import { createGoods, updateGoods, type ProductTableRow } from '../../api/services/products';
import { getApiErrorMessage } from '../../api/errorGuidance';

type ImportPreviewRow = GoodsInventorySnapshotRecord & {
  previewRowId: string;
  goodsInput: string;
  matchLabel: string;
  skip: boolean;
};

type Props = {
  canEditGoods: boolean;
  cutoffDate: string;
  defaultWarehouseId: string;
  goods: ProductTableRow[];
  onConfirmed: (warehouseId: string, cutoffDate: string) => void | Promise<void>;
  onGoodsChanged: (goods: ProductTableRow) => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  warehouses: WarehouseRecord[];
};

type GoodsEditorState = {
  goodsCode: string;
  goodsId: string;
  goodsName: string;
  mode: 'create' | 'edit';
  previewRowId: string;
};

type InventoryFieldMapping = WarehouseInventoryImportSettings['fields'];
type InventoryTemplateUsage = {
  templateId: string;
  templateBindingVersion?: number;
  sourceColumns: string[];
  fields: InventoryFieldMapping;
  override: boolean;
};

const codeHeaders = ['货品编号', ['货品', '编码'].join(''), '库存编号', '库存编码', '商品编号', '商品编码'];
const nameHeaders = ['货品名称', '库存名称', '商品名称', '品名'];
const quantityHeaders = ['仓储库存', '正品库存', '库存'];
const defaultFieldMapping: InventoryFieldMapping = { goodsCode: '货品编号', goodsName: '货品名称', quantity: '库存' };

class InventoryFileError extends Error {}

function fileArrayBuffer(file: File) {
  if (typeof file.arrayBuffer === 'function') return file.arrayBuffer();
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener('load', () => reader.result instanceof ArrayBuffer ? resolve(reader.result) : reject(new Error('文件读取失败。')));
    reader.addEventListener('error', () => reject(reader.error ?? new Error('文件读取失败。')));
    reader.readAsArrayBuffer(file);
  });
}

function parseCsv(text: string) {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === '"') {
      if (quoted && text[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (char === ',' && !quoted) {
      row.push(cell);
      cell = '';
    } else if ((char === '\n' || char === '\r') && !quoted) {
      if (char === '\r' && text[index + 1] === '\n') index += 1;
      row.push(cell);
      if (row.some((value) => value.trim())) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += char;
    }
  }
  row.push(cell);
  if (row.some((value) => value.trim())) rows.push(row);
  return rows;
}

async function rowsFromFile(file: File): Promise<unknown[][]> {
  if (/\.csv$/i.test(file.name)) {
    const bytes = await fileArrayBuffer(file);
    let text: string;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      text = new TextDecoder('gb18030').decode(bytes);
    }
    return parseCsv(text.replace(/^\uFEFF/, ''));
  }
  const workbook = await readExcelFile(file) as unknown;
  if (!Array.isArray(workbook)) return [];
  const first = workbook[0] as { data?: unknown[][] } | unknown[] | undefined;
  return first && !Array.isArray(first) && Array.isArray(first.data) ? first.data : workbook as unknown[][];
}

function spreadsheetCellText(value: unknown) {
  const raw = String(value ?? '').trim();
  const formulaText = raw.match(/^="([\s\S]*)"$/);
  if (formulaText) return formulaText[1].replace(/""/g, '"').trim();
  const numericFormula = raw.match(/^=\s*([+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)\s*$/);
  return numericFormula ? numericFormula[1] : raw;
}

function spreadsheetQuantity(value: unknown) {
  if (typeof value === 'number') return value;
  const text = spreadsheetCellText(value);
  const normalized = /^[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/.test(text)
    ? text.replaceAll(',', '')
    : text;
  return Number(normalized);
}

function normalizedImportRows(rows: unknown[][], preferredMapping?: InventoryFieldMapping) {
  const preferredHeaders = preferredMapping ? Object.values(preferredMapping).filter(Boolean) : [];
  const knownHeaders = [...preferredHeaders, ...codeHeaders, ...nameHeaders, ...quantityHeaders];
  const headerRowIndex = rows.findIndex((row) => row.some((cell) => knownHeaders.includes(spreadsheetCellText(cell))));
  if (headerRowIndex < 0) throw new InventoryFileError('缺少可识别的库存表头，请在文件中保留列名。');
  const headers = rows[headerRowIndex].map(spreadsheetCellText);
  const chooseHeader = (preferred: string | undefined, candidates: string[]) => preferred && headers.includes(preferred)
    ? preferred
    : candidates.find((candidate) => headers.includes(candidate)) ?? '';
  const mapping: InventoryFieldMapping = {
    goodsCode: chooseHeader(preferredMapping?.goodsCode, codeHeaders),
    goodsName: chooseHeader(preferredMapping?.goodsName, nameHeaders),
    quantity: chooseHeader(preferredMapping?.quantity, quantityHeaders)
  };
  const codeIndex = headers.indexOf(mapping.goodsCode);
  const nameIndex = headers.indexOf(mapping.goodsName);
  const quantityIndex = headers.indexOf(mapping.quantity);
  if (codeIndex < 0 || nameIndex < 0 || quantityIndex < 0) throw new InventoryFileError('请为货品编号、货品名称和库存数量选择对应列。');
  const sourceQuantityHeader = headers[quantityIndex];
  const parsed = rows.slice(headerRowIndex + 1).flatMap((row, index) => {
    const goodsCode = spreadsheetCellText(row[codeIndex]);
    const goodsName = spreadsheetCellText(row[nameIndex]);
    const rawQuantity = row[quantityIndex];
    const quantityText = spreadsheetCellText(rawQuantity);
    if (!goodsCode && !goodsName && !quantityText) return [];
    const quantity = spreadsheetQuantity(rawQuantity);
    if (!goodsCode || !goodsName) throw new InventoryFileError(`第 ${headerRowIndex + index + 2} 行缺少货品编号或货品名称。`);
    if (!Number.isInteger(quantity) || quantity < 0) throw new InventoryFileError(`第 ${headerRowIndex + index + 2} 行库存必须是非负整数。`);
    return [{ importedGoodsCode: goodsCode, importedGoodsName: goodsName, goodsCode, goodsName, quantity }];
  });
  if (parsed.length === 0) throw new InventoryFileError('模板中没有可导入的库存行。');
  return { headers: headers.filter(Boolean), mapping, rows: parsed, sourceQuantityHeader };
}

function matchLabel(row: GoodsInventorySnapshotRecord) {
  if (!row.goodsId) return '待匹配';
  if (row.matchStatus === 'manual') return row.nameMismatch ? '已手动匹配 · 名称不同' : '已手动匹配';
  return row.nameMismatch ? '已自动匹配 · 名称不同' : '已自动匹配';
}

export function WarehouseInventoryImportModal({ canEditGoods, cutoffDate, defaultWarehouseId, goods, onConfirmed, onGoodsChanged, onOpenChange, open, warehouses }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [warehouseId, setWarehouseId] = useState(defaultWarehouseId === 'all' ? '' : defaultWarehouseId);
  const [inventoryDate, setInventoryDate] = useState(cutoffDate);
  const [fileName, setFileName] = useState('');
  const [sourceRows, setSourceRows] = useState<Array<Record<string, unknown>>>([]);
  const [fileRows, setFileRows] = useState<unknown[][]>([]);
  const [fileHeaders, setFileHeaders] = useState<string[]>([]);
  const [fieldMapping, setFieldMapping] = useState<InventoryFieldMapping>(defaultFieldMapping);
  const [previewRows, setPreviewRows] = useState<ImportPreviewRow[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState<'preview' | 'confirm' | null>(null);
  const [goodsEditor, setGoodsEditor] = useState<GoodsEditorState | null>(null);
  const [goodsSaving, setGoodsSaving] = useState(false);
  const [templates, setTemplates] = useState<ImportTemplateRecord[]>([]);
  const [templateBinding, setTemplateBinding] = useState<WarehouseImportTemplateBinding | null>(null);
  const [selectedTemplateId, setSelectedTemplateId] = useState('');
  const [templateUnlocked, setTemplateUnlocked] = useState(false);
  const [unlockConfirmOpen, setUnlockConfirmOpen] = useState(false);
  const [templateLoading, setTemplateLoading] = useState(false);

  useEffect(() => {
    if (!open) return;
    setWarehouseId(defaultWarehouseId === 'all' ? '' : defaultWarehouseId);
    setInventoryDate(cutoffDate);
    setFileName('');
    setSourceRows([]);
    setFileRows([]);
    setFileHeaders([]);
    setFieldMapping(defaultFieldMapping);
    setPreviewRows([]);
    setMessage(null);
    setGoodsEditor(null);
    setTemplateUnlocked(false);
    setUnlockConfirmOpen(false);
  }, [cutoffDate, defaultWarehouseId, open]);

  useEffect(() => {
    if (!open || !warehouseId) {
      setTemplateBinding(null);
      setSelectedTemplateId('');
      return;
    }
    let cancelled = false;
    setTemplateLoading(true);
    void Promise.all([
      listImportTemplates('inventory'),
      getWarehouseImportTemplateBinding(warehouseId, 'inventory')
    ]).then(([templatesResponse, bindingResponse]) => {
      if (cancelled) return;
      setTemplates(templatesResponse.data);
      setTemplateBinding(bindingResponse.data);
      setSelectedTemplateId(bindingResponse.data?.templateId ?? '');
      const mapping = bindingResponse.data?.template.fields;
      if (mapping?.goodsCode && mapping.goodsName && mapping.quantity) {
        setFieldMapping({ goodsCode: mapping.goodsCode, goodsName: mapping.goodsName, quantity: mapping.quantity });
      }
      setMessage(bindingResponse.data ? null : '该仓库尚未设置库存默认模板，请先到仓库设置中完成模板设置。');
    }).catch((error) => {
      if (!cancelled) setMessage(`模板加载失败：${getApiErrorMessage(error, '请稍后重试。')}`);
    }).finally(() => {
      if (!cancelled) setTemplateLoading(false);
    });
    return () => { cancelled = true; };
  }, [open, warehouseId]);

  const warehouseOptions = warehouses
    .filter((warehouse) => warehouse.status !== 'archived' && warehouse.status !== '已归档')
    .map((warehouse) => ({ label: warehouse.name, value: warehouse.id }));
  const selectedTemplate = templates.find((template) => template.id === selectedTemplateId) ?? templateBinding?.template;
  const fieldOptions = fileHeaders.map((header) => ({ label: header, value: header }));
  const goodsOptions = useMemo(() => goods
    .filter((row) => row.status !== 'archived' && row.status !== '已归档')
    .map((row) => {
      const goodsCode = String(row.goodsCode ?? row.salesUnitCode ?? '');
      const goodsName = String(row.goodsName ?? row.name ?? '');
      return { label: `${goodsCode} · ${goodsName}`, value: goodsCode };
    }), [goods]);
  const unresolvedCount = previewRows.filter((row) => !row.skip && !row.goodsId).length;
  const includedCount = previewRows.filter((row) => !row.skip).length;
  const sortedPreviewRows = useMemo(() => previewRows
    .map((row, sourceIndex) => ({ row, sourceIndex }))
    .sort((left, right) => {
      const priority = (row: ImportPreviewRow) => {
        if (!row.skip && !row.goodsId) return 0;
        if (!row.skip && row.nameMismatch) return 1;
        if (!row.skip) return 2;
        if (!row.goodsId) return 3;
        return 4;
      };
      return priority(left.row) - priority(right.row) || left.sourceIndex - right.sourceIndex;
    })
    .map(({ row }) => row), [previewRows]);

  function currentTemplateUsage(): InventoryTemplateUsage {
    return {
      templateId: selectedTemplateId,
      ...(selectedTemplateId === templateBinding?.templateId ? { templateBindingVersion: templateBinding.bindingVersion } : {}),
      sourceColumns: fileHeaders,
      fields: fieldMapping,
      override: templateUnlocked
    };
  }

  async function preview(rows = sourceRows, importTemplate = currentTemplateUsage()) {
    if (!warehouseId) {
      setMessage('请先选择库存所属仓库。');
      return;
    }
    if (rows.length === 0) {
      setMessage('请先选择库存文件。');
      return;
    }
    setBusy('preview');
    try {
      const response = await previewGoodsInventorySnapshot({ cutoffDate: inventoryDate, warehouseId, rows, importTemplate });
      const resultRows = Array.isArray(response.data.rows) ? response.data.rows : [];
      setPreviewRows(resultRows.map((row, index) => ({
        ...row,
        previewRowId: `${index}-${row.importedGoodsCode}-${row.importedGoodsName}`,
        goodsInput: row.goodsId ? row.goodsCode : '',
        matchLabel: matchLabel(row),
        skip: Number(row.quantity) === 0
      })));
      const pending = resultRows.filter((row) => Number(row.quantity) !== 0 && !row.goodsId).length;
      const skippedZero = resultRows.filter((row) => Number(row.quantity) === 0).length;
      setMessage(pending > 0
        ? `已读取 ${resultRows.length} 行；已默认排除 ${skippedZero} 行零库存，还有 ${pending} 行需要通过下拉选单匹配。`
        : `已读取 ${resultRows.length} 行；已默认排除 ${skippedZero} 行零库存，其余货品已匹配，可确认导入。`);
    } catch (error) {
      setPreviewRows([]);
      setMessage(`库存检查失败：${getApiErrorMessage(error, '请检查文件内容。')}`);
    } finally {
      setBusy(null);
    }
  }

  async function readFile(file: File) {
    setBusy('preview');
    setMessage('正在读取库存文件...');
    try {
      let activeTemplate = selectedTemplate;
      let activeBinding = templateBinding;
      if (!activeTemplate && warehouseId) {
        const response = await getWarehouseImportTemplateBinding(warehouseId, 'inventory');
        activeTemplate = response.data?.template;
        activeBinding = response.data;
        if (response.data) {
          setTemplateBinding(response.data);
          setSelectedTemplateId(response.data.templateId);
        }
      }
      if (!activeTemplate) throw new InventoryFileError('该仓库没有可用的库存模板，请先到仓库设置中配置默认模板。');
      const inspection = await inspectImportTemplateFile({ kind: 'inventory', file, templateId: activeTemplate.id });
      const validation = inspection.data.sheets.flatMap((sheet) => sheet.headerCandidates).find((candidate) => candidate.validation)?.validation;
      if (validation && !validation.valid) {
        throw new InventoryFileError(`缺少关键列：${validation.missing.map((item) => `“${item.label}”（模板列“${item.expectedColumn}”）`).join('、')}。请补齐后重新上传。`);
      }
      const rows = await rowsFromFile(file);
      setFileName(file.name);
      setFileRows(rows);
      let parsed;
      try {
        parsed = normalizedImportRows(rows, activeTemplate.fields as InventoryFieldMapping);
      } catch (error) {
        if (!(error instanceof InventoryFileError)) throw error;
        const headerRow = rows
          .slice(0, 20)
          .filter((row) => row.some((cell) => spreadsheetCellText(cell)))
          .sort((left, right) => right.filter((cell) => spreadsheetCellText(cell)).length - left.filter((cell) => spreadsheetCellText(cell)).length)[0] ?? [];
        const headers = headerRow.map(spreadsheetCellText).filter(Boolean);
        if (headers.length === 0) throw error;
        const preferred = activeTemplate.fields as InventoryFieldMapping;
        const suggested = (value: string | undefined, aliases: string[]) => value && headers.includes(value)
          ? value
          : aliases.find((alias) => headers.includes(alias)) ?? '';
        setFileHeaders(headers);
        setFieldMapping({
          goodsCode: suggested(preferred?.goodsCode, codeHeaders),
          goodsName: suggested(preferred?.goodsName, nameHeaders),
          quantity: suggested(preferred?.quantity, quantityHeaders)
        });
        setSourceRows([]);
        setPreviewRows([]);
        setMessage(templateUnlocked ? '已读取文件表头，请选择货品编号、货品名称和库存数量对应列。' : '当前文件缺少默认模板要求的关键列；如需临时更换模板，请先解锁。');
        setBusy(null);
        return;
      }
      setFileHeaders(parsed.headers);
      setFieldMapping(parsed.mapping);
      setSourceRows(parsed.rows);
      setMessage(`已识别 ${parsed.rows.length} 行；库存来源列为“${parsed.sourceQuantityHeader}”。正在匹配货品...`);
      await preview(parsed.rows, {
        templateId: activeTemplate.id,
        ...(activeBinding?.templateId === activeTemplate.id ? { templateBindingVersion: activeBinding.bindingVersion } : {}),
        sourceColumns: parsed.headers,
        fields: parsed.mapping,
        override: templateUnlocked
      });
    } catch (error) {
      setFileName(file.name);
      setSourceRows([]);
      setFileRows([]);
      setFileHeaders([]);
      setPreviewRows([]);
      setMessage(`文件读取失败：${error instanceof InventoryFileError ? error.message : getApiErrorMessage(error, '请使用 CSV 或 XLSX 文件。')}`);
      setBusy(null);
    }
  }

  async function updateFieldMapping(key: keyof InventoryFieldMapping, value: string) {
    if (!templateUnlocked) return;
    const nextMapping = { ...fieldMapping, [key]: value };
    setFieldMapping(nextMapping);
    try {
      const parsed = normalizedImportRows(fileRows, nextMapping);
      setSourceRows(parsed.rows);
      setMessage(`已按新的字段对应识别 ${parsed.rows.length} 行，正在重新匹配货品...`);
      await preview(parsed.rows, {
        templateId: selectedTemplateId,
        ...(selectedTemplateId === templateBinding?.templateId ? { templateBindingVersion: templateBinding.bindingVersion } : {}),
        sourceColumns: parsed.headers,
        fields: parsed.mapping,
        override: true
      });
    } catch (error) {
      setSourceRows([]);
      setPreviewRows([]);
      setMessage(`字段对应失败：${error instanceof InventoryFileError ? error.message : getApiErrorMessage(error, '请重新选择对应列。')}`);
    }
  }

  function changeTemplate(templateId: string) {
    if (!templateUnlocked) return;
    const template = templates.find((candidate) => candidate.id === templateId);
    if (!template) return;
    setSelectedTemplateId(templateId);
    setFieldMapping(template.fields as InventoryFieldMapping);
    setFileName('');
    setFileRows([]);
    setFileHeaders([]);
    setSourceRows([]);
    setPreviewRows([]);
    setMessage(`本次导入已切换为“${template.name} V${template.version}”，请重新选择文件。仓库默认模板未改变。`);
  }

  function applyGoodsMatch(rowId: string, matched: ProductTableRow) {
    setPreviewRows((current) => current.map((row) => {
      if (row.previewRowId !== rowId) return row;
      const goodsId = String(matched.goodsId ?? matched.salesUnitId ?? '');
      const goodsCode = String(matched.goodsCode ?? matched.salesUnitCode ?? '');
      const goodsName = String(matched.goodsName ?? matched.name ?? goodsCode);
      const next = { ...row, goodsInput: goodsCode, goodsId, goodsCode, goodsName, matchStatus: 'manual' as const, nameMismatch: Boolean(row.importedGoodsName && row.importedGoodsName !== goodsName), skip: false };
      return { ...next, matchLabel: matchLabel(next) };
    }));
  }

  function updateGoodsMatch(rowId: string, value: string) {
    const matched = goods.find((row) => String(row.goodsCode ?? row.salesUnitCode ?? '') === value || String(row.goodsId ?? row.salesUnitId ?? '') === value);
    if (matched) {
      applyGoodsMatch(rowId, matched);
      return;
    }
    setPreviewRows((current) => current.map((row) => row.previewRowId === rowId
      ? { ...row, goodsInput: '', goodsId: '', goodsCode: '', goodsName: '', matchStatus: 'unmatched', matchLabel: '待匹配' }
      : row));
  }

  function openCreateGoods(row: ImportPreviewRow) {
    setGoodsEditor({
      goodsCode: String(row.importedGoodsCode ?? ''),
      goodsId: '',
      goodsName: String(row.importedGoodsName ?? ''),
      mode: 'create',
      previewRowId: row.previewRowId
    });
  }

  function openEditGoods(row: ImportPreviewRow) {
    setGoodsEditor({
      goodsCode: row.goodsCode,
      goodsId: row.goodsId,
      goodsName: row.goodsName,
      mode: 'edit',
      previewRowId: row.previewRowId
    });
  }

  async function saveGoodsEditor() {
    if (!goodsEditor || !goodsEditor.goodsName.trim()) {
      setMessage('请填写货品中心的货品名称。');
      return;
    }
    setGoodsSaving(true);
    try {
      const response = goodsEditor.mode === 'create'
        ? await createGoods({
            goodsCode: goodsEditor.goodsCode,
            goodsName: goodsEditor.goodsName.trim(),
            goodsStatus: '启用',
            goodsComponents: []
          })
        : await updateGoods(goodsEditor.goodsId, { goodsName: goodsEditor.goodsName.trim() });
      const saved = response.data;
      const savedGoodsId = String(saved.goodsId ?? saved.salesUnitId ?? goodsEditor.goodsId);
      const savedGoodsName = String(saved.goodsName ?? saved.name ?? goodsEditor.goodsName.trim());
      onGoodsChanged(saved);
      if (goodsEditor.mode === 'create') {
        applyGoodsMatch(goodsEditor.previewRowId, saved);
        setMessage(`已在货品中心创建 ${goodsEditor.goodsCode}，并完成当前行匹配。`);
      } else {
        setPreviewRows((current) => current.map((row) => {
          if (row.goodsId !== savedGoodsId) return row;
          const next = {
            ...row,
            goodsName: savedGoodsName,
            nameMismatch: Boolean(row.importedGoodsName && row.importedGoodsName !== savedGoodsName)
          };
          return { ...next, matchLabel: matchLabel(next) };
        }));
        setMessage(`货品中心名称已修改为“${savedGoodsName}”。`);
      }
      setGoodsEditor(null);
    } catch (error) {
      setMessage(`货品保存失败：${getApiErrorMessage(error, '请检查货品编号、名称和权限。')}`);
    } finally {
      setGoodsSaving(false);
    }
  }

  function updateSkip(rowId: string, skip: boolean) {
    const nextRows = previewRows.map((row) => row.previewRowId === rowId ? { ...row, skip } : row);
    setPreviewRows(nextRows);
    const pending = nextRows.filter((row) => !row.skip && !row.goodsId).length;
    const skipped = nextRows.filter((row) => row.skip).length;
    setMessage(pending > 0
      ? `已读取 ${nextRows.length} 行，还有 ${pending} 行需要通过下拉选单匹配或选择不导入。`
      : `已读取 ${nextRows.length} 行；已排除 ${skipped} 行零库存，其余 ${nextRows.length - skipped} 行可确认导入。`);
  }

  async function submitImport() {
    if (unresolvedCount > 0) {
      setMessage(`还有 ${unresolvedCount} 行未匹配，请先通过下拉选单指定货品。`);
      return;
    }
    if (includedCount === 0) {
      setMessage('没有需要导入的库存行。');
      return;
    }
    setBusy('confirm');
    try {
      await confirmGoodsInventorySnapshot({ cutoffDate: inventoryDate, warehouseId, rows: previewRows, importTemplate: currentTemplateUsage() });
    } catch (error) {
      setMessage(`库存导入失败：${getApiErrorMessage(error, '请检查匹配结果后重试。')}`);
      setBusy(null);
      return;
    }
    try {
      await onConfirmed(warehouseId, inventoryDate);
      setMessage(`库存已导入：${includedCount} 个来源行已写入 ${warehouses.find((item) => item.id === warehouseId)?.name ?? '所选仓库'}。`);
      onOpenChange(false);
    } catch {
      setMessage('库存已成功写入，但明细刷新失败。请关闭后重新打开库存页面，勿重复导入。');
    } finally {
      setBusy(null);
    }
  }

  const columns: Column<ImportPreviewRow>[] = [
    { key: 'importedGoodsCode', title: '货品编号\n上传文件', width: 160 },
    { key: 'importedGoodsName', title: '货品名称\n上传文件', width: 220 },
    { key: 'quantity', title: '库存', type: 'quantity', width: 100 },
    {
      key: 'goodsInput',
      title: '货品编号\nCogentia',
      width: 340,
      render: (row) => <Select
        ariaLabel={`${row.importedGoodsCode} 匹配货品`}
        disabled={row.skip}
        menuClassName="warehouse-inventory-import__goods-menu"
        menuFooter={!row.goodsId ? (
          canEditGoods
            ? <Button leadingIcon={<Plus aria-hidden size={15} />} onClick={() => openCreateGoods(row)} variant="ghost">创建货品 {row.importedGoodsCode}</Button>
            : <span className="ds-value ds-value--muted">需要货品编辑权限才能创建</span>
        ) : undefined}
        menuMinWidth={560}
        onValueChange={(value) => updateGoodsMatch(row.previewRowId, value)}
        options={goodsOptions}
        placeholder="请选择 Cogentia 货品"
        value={row.goodsInput}
      />
    },
    {
      key: 'goodsName',
      title: '货品名称\nCogentia',
      width: 240,
      render: (row) => row.goodsId ? (
        <div className="warehouse-inventory-import__system-name">
          <span>{row.goodsName || '—'}</span>
          {canEditGoods ? <Button aria-label={`编辑 Cogentia 货品名称 ${row.goodsCode}`} leadingIcon={<PencilLine aria-hidden size={14} />} onClick={() => openEditGoods(row)} variant="ghost">编辑名称</Button> : null}
        </div>
      ) : <span className="ds-value ds-value--muted">待匹配</span>
    },
    {
      key: 'matchLabel',
      title: '匹配状态',
      width: 190,
      render: (row) => (
        <div className="warehouse-inventory-import__match-status">
          <StatusBadge label={row.matchLabel} status={!row.goodsId || row.nameMismatch ? 'warning' : 'active'} size="sm" />
        </div>
      )
    },
    {
      key: 'skip',
      title: '导入处理',
      width: 120,
      render: (row) => Number(row.quantity) === 0
        ? <Checkbox aria-label={`${row.importedGoodsCode} 不导入`} checked={row.skip} id={`skip-inventory-${row.previewRowId}`} label="不导入" onChange={(event) => updateSkip(row.previewRowId, event.target.checked)} />
        : <span className="ds-value ds-value--muted">导入</span>
    }
  ];

  return (
    <Modal
      description="上传包含货品编号、货品名称、库存的 CSV 或 XLSX。系统先自动匹配，任何一行都可以通过下拉选单重新指定货品。"
      onOpenChange={(nextOpen) => busy === null && onOpenChange(nextOpen)}
      open={open}
      size={previewRows.length > 0 ? 'workspace' : 'md'}
      title="导入仓库库存"
    >
      <div className={`warehouse-inventory-import${previewRows.length === 0 ? ' warehouse-inventory-import--empty' : ''}`}>
        <div className="warehouse-inventory-import__controls">
          <label className="warehouse-inventory-import__field"><span>仓库</span><Select ariaLabel="库存所属仓库" onValueChange={(value) => { setWarehouseId(value); setTemplateUnlocked(false); setFileName(''); setFileRows([]); setFileHeaders([]); setSourceRows([]); setPreviewRows([]); setMessage(null); }} options={warehouseOptions} placeholder="请选择仓库" value={warehouseId} /></label>
          <label className="warehouse-inventory-import__field"><span>库存日期</span><DatePicker ariaLabel="库存日期" onValueChange={(value) => { setInventoryDate(value); setPreviewRows([]); }} value={inventoryDate} /></label>
          <label className="warehouse-inventory-import__field"><span>本次模板</span><Select ariaLabel="库存导入模板" disabled={!templateUnlocked || templateLoading} loading={templateLoading} loadingLabel="加载模板中" onValueChange={changeTemplate} options={templates.map((template) => ({ label: `${template.name} · V${template.version}`, value: template.id }))} placeholder="尚未设置默认模板" value={selectedTemplateId} /></label>
          <div className="warehouse-inventory-import__field warehouse-inventory-import__file-field"><span>模板状态</span><div className="warehouse-inventory-import__file-control"><StatusBadge label={templateUnlocked ? '本次已解锁' : '默认模板已锁定'} status={templateUnlocked ? 'warning' : 'locked'} size="sm" />{selectedTemplateId ? <Button leadingIcon={templateUnlocked ? <LockKeyhole aria-hidden size={16} /> : <UnlockKeyhole aria-hidden size={16} />} onClick={() => templateUnlocked ? setTemplateUnlocked(false) : setUnlockConfirmOpen(true)} variant="secondary">{templateUnlocked ? '重新锁定' : '解锁本次模板'}</Button> : null}</div></div>
          <input
            accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            aria-label="选择库存文件"
            className="core-page__file-input"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void readFile(file);
              event.target.value = '';
            }}
            ref={inputRef}
            type="file"
          />
          <div className="warehouse-inventory-import__field warehouse-inventory-import__file-field">
            <span>库存文件</span>
            <div className="warehouse-inventory-import__file-control">
              <Button disabled={!warehouseId || !selectedTemplateId || templateLoading} leadingIcon={<FileUp aria-hidden size={16} />} loading={busy === 'preview'} loadingLabel="正在检查" onClick={() => inputRef.current?.click()} variant="primary">
                选择 CSV / XLSX
              </Button>
              <span className="ds-value ds-value--muted">{fileName || '尚未选择文件'}</span>
            </div>
          </div>
        </div>
        {fileHeaders.length > 0 ? (
          <section aria-label="库存文件字段对应" className="warehouse-inventory-import__field-mapping">
            <div className="warehouse-inventory-import__field-mapping-copy">
              <strong>库存文件字段对应</strong>
              <span>{templateUnlocked ? '本次模板已解锁，可以临时调整字段；不会改变仓库默认模板。' : '系统已按仓库默认模板识别；需要修改时请先解锁确认。'}</span>
            </div>
            <label className="warehouse-inventory-import__field"><span>货品编号</span><Select ariaLabel="货品编号对应列" disabled={!templateUnlocked} onValueChange={(value) => void updateFieldMapping('goodsCode', value)} options={fieldOptions} value={fieldMapping.goodsCode} /></label>
            <label className="warehouse-inventory-import__field"><span>货品名称</span><Select ariaLabel="货品名称对应列" disabled={!templateUnlocked} onValueChange={(value) => void updateFieldMapping('goodsName', value)} options={fieldOptions} value={fieldMapping.goodsName} /></label>
            <label className="warehouse-inventory-import__field"><span>库存数量</span><Select ariaLabel="库存数量对应列" disabled={!templateUnlocked} onValueChange={(value) => void updateFieldMapping('quantity', value)} options={fieldOptions} value={fieldMapping.quantity} /></label>
          </section>
        ) : null}
        <div className="warehouse-inventory-import__notice">
          {message ? <FeedbackNotice tone={/失败|缺少|还有|未匹配/.test(message) ? 'warning' : 'info'}>{message}</FeedbackNotice> : null}
        </div>
        {previewRows.length > 0 ? (
          <div className="warehouse-inventory-import__preview ds-scrollarea">
            <DataTable columns={columns} density="compact" emptyState={{ title: '暂无待导入行' }} fit="content" preferenceKey="inventory.goods-import-preview" rowKey="previewRowId" rows={sortedPreviewRows} />
          </div>
        ) : null}
        <div className="warehouse-inventory-import__actions">
          <span className="ds-value ds-value--muted">确认后将替换所选仓库在该日期的整份货品库存快照。</span>
          <Button disabled={includedCount === 0 || unresolvedCount > 0} loading={busy === 'confirm'} loadingLabel="正在导入" onClick={() => void submitImport()} variant="primary">
            {unresolvedCount > 0 ? `还有 ${unresolvedCount} 行待匹配` : `确认导入 ${includedCount} 行`}
          </Button>
        </div>
      </div>
      <Modal
        closeOnBackdrop={!goodsSaving}
        closeOnEscape={!goodsSaving}
        description={goodsEditor?.mode === 'create' ? '编号使用上传文件的货品编号；名称可在此编辑，也可稍后在货品中心继续维护。' : '此修改会同步到货品中心，并更新当前导入中的名称对照。'}
        onOpenChange={(nextOpen) => !nextOpen && !goodsSaving && setGoodsEditor(null)}
        open={Boolean(goodsEditor)}
        title={goodsEditor?.mode === 'create' ? '创建 Cogentia 货品' : '修改 Cogentia 货品名称'}
      >
        {goodsEditor ? (
          <div className="warehouse-inventory-import__goods-editor">
            <label><span>货品编号</span><input className="ds-input" disabled value={goodsEditor.goodsCode} /></label>
            <label><span>货品名称</span><input aria-label="Cogentia 货品名称" autoFocus className="ds-input" onChange={(event) => setGoodsEditor((current) => current ? { ...current, goodsName: event.target.value } : current)} value={goodsEditor.goodsName} /></label>
            <div className="warehouse-inventory-import__goods-editor-actions">
              <Button disabled={goodsSaving} onClick={() => setGoodsEditor(null)} variant="secondary">取消</Button>
              <Button loading={goodsSaving} loadingLabel="正在保存" onClick={() => void saveGoodsEditor()} variant="primary">{goodsEditor.mode === 'create' ? '创建并匹配' : '保存名称'}</Button>
            </div>
          </div>
        ) : null}
      </Modal>
      <ConfirmDialog
        confirmText="确认解锁"
        description="解锁后可以为本次导入临时更换模板或字段映射；当前文件和检查结果会被清空，仓库默认模板不会改变。"
        onCancel={() => setUnlockConfirmOpen(false)}
        onConfirm={() => {
          setUnlockConfirmOpen(false);
          setTemplateUnlocked(true);
          setFileName('');
          setFileRows([]);
          setFileHeaders([]);
          setSourceRows([]);
          setPreviewRows([]);
          setMessage('本次模板已解锁，请选择模板后重新上传文件。');
        }}
        open={unlockConfirmOpen}
        risk="normal"
        title="解锁本次库存模板"
      />
    </Modal>
  );
}
