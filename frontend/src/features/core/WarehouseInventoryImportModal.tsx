import { useEffect, useMemo, useRef, useState } from 'react';
import readExcelFile from 'read-excel-file/browser';
import { FileUp } from 'lucide-react';
import {
  Button,
  Checkbox,
  DataTable,
  DatePicker,
  FeedbackNotice,
  Modal,
  Select,
  StatusBadge,
  type Column
} from '@ds';
import {
  confirmGoodsInventorySnapshot,
  previewGoodsInventorySnapshot,
  type GoodsInventorySnapshotRecord,
  type WarehouseRecord
} from '../../api/services/inventory';
import type { ProductTableRow } from '../../api/services/products';
import { getApiErrorMessage } from '../../api/errorGuidance';

type ImportPreviewRow = GoodsInventorySnapshotRecord & {
  previewRowId: string;
  goodsInput: string;
  matchLabel: string;
  skip: boolean;
};

type Props = {
  cutoffDate: string;
  defaultWarehouseId: string;
  goods: ProductTableRow[];
  onConfirmed: (warehouseId: string, cutoffDate: string) => void | Promise<void>;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  warehouses: WarehouseRecord[];
};

const codeHeaders = ['货品编号', ['货品', '编码'].join('')];
const nameHeaders = ['货品名称'];
const quantityHeaders = ['仓储库存', '正品库存', '库存'];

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

function headerIndex(headers: string[], candidates: string[]) {
  return candidates.map((candidate) => headers.indexOf(candidate)).find((index) => index >= 0) ?? -1;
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

function normalizedImportRows(rows: unknown[][]) {
  const headerRowIndex = rows.findIndex((row) => row.some((cell) => codeHeaders.includes(String(cell ?? '').trim())));
  if (headerRowIndex < 0) throw new InventoryFileError('缺少“货品编号”列。');
  const headers = rows[headerRowIndex].map(spreadsheetCellText);
  const codeIndex = headerIndex(headers, codeHeaders);
  const nameIndex = headerIndex(headers, nameHeaders);
  const quantityIndex = headerIndex(headers, quantityHeaders);
  if (nameIndex < 0 || quantityIndex < 0) throw new InventoryFileError('模板必须包含“货品编号、货品名称、库存”三列。');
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
  return { rows: parsed, sourceQuantityHeader };
}

function matchLabel(row: GoodsInventorySnapshotRecord) {
  if (!row.goodsId) return '待匹配';
  if (row.matchStatus === 'manual') return row.nameMismatch ? '已手动匹配 · 名称不同' : '已手动匹配';
  return row.nameMismatch ? '已自动匹配 · 名称不同' : '已自动匹配';
}

export function WarehouseInventoryImportModal({ cutoffDate, defaultWarehouseId, goods, onConfirmed, onOpenChange, open, warehouses }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [warehouseId, setWarehouseId] = useState(defaultWarehouseId === 'all' ? '' : defaultWarehouseId);
  const [inventoryDate, setInventoryDate] = useState(cutoffDate);
  const [fileName, setFileName] = useState('');
  const [sourceRows, setSourceRows] = useState<Array<Record<string, unknown>>>([]);
  const [previewRows, setPreviewRows] = useState<ImportPreviewRow[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState<'preview' | 'confirm' | null>(null);

  useEffect(() => {
    if (!open) return;
    setWarehouseId(defaultWarehouseId === 'all' ? '' : defaultWarehouseId);
    setInventoryDate(cutoffDate);
    setFileName('');
    setSourceRows([]);
    setPreviewRows([]);
    setMessage(null);
  }, [cutoffDate, defaultWarehouseId, open]);

  const warehouseOptions = warehouses
    .filter((warehouse) => warehouse.status !== 'archived' && warehouse.status !== '已归档')
    .map((warehouse) => ({ label: warehouse.name, value: warehouse.id }));
  const goodsOptions = useMemo(() => goods
    .filter((row) => row.status !== 'archived' && row.status !== '已归档')
    .map((row) => {
      const goodsCode = String(row.goodsCode ?? row.salesUnitCode ?? '');
      const goodsName = String(row.goodsName ?? row.name ?? '');
      return { label: `${goodsCode} · ${goodsName}`, value: goodsCode };
    }), [goods]);
  const unresolvedCount = previewRows.filter((row) => !row.skip && !row.goodsId).length;
  const includedCount = previewRows.filter((row) => !row.skip).length;

  async function preview(rows = sourceRows) {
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
      const response = await previewGoodsInventorySnapshot({ cutoffDate: inventoryDate, warehouseId, rows });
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
      const parsed = normalizedImportRows(await rowsFromFile(file));
      setFileName(file.name);
      setSourceRows(parsed.rows);
      setMessage(`已识别 ${parsed.rows.length} 行；库存来源列为“${parsed.sourceQuantityHeader}”。正在匹配货品...`);
      await preview(parsed.rows);
    } catch (error) {
      setFileName(file.name);
      setSourceRows([]);
      setPreviewRows([]);
      setMessage(`文件读取失败：${error instanceof InventoryFileError ? error.message : getApiErrorMessage(error, '请使用 CSV 或 XLSX 文件。')}`);
      setBusy(null);
    }
  }

  function updateGoodsMatch(rowId: string, value: string) {
    const matched = goods.find((row) => String(row.goodsCode ?? row.salesUnitCode ?? '') === value || String(row.goodsId ?? row.salesUnitId ?? '') === value);
    setPreviewRows((current) => current.map((row) => {
      if (row.previewRowId !== rowId) return row;
      if (!matched) return { ...row, goodsInput: '', goodsId: '', goodsCode: '', goodsName: '', matchStatus: 'unmatched', matchLabel: '待匹配' };
      const goodsId = String(matched.goodsId ?? matched.salesUnitId ?? '');
      const goodsCode = String(matched.goodsCode ?? matched.salesUnitCode ?? '');
      const goodsName = String(matched.goodsName ?? matched.name ?? goodsCode);
      const next = { ...row, goodsInput: goodsCode, goodsId, goodsCode, goodsName, matchStatus: 'manual' as const, nameMismatch: Boolean(row.importedGoodsName && row.importedGoodsName !== goodsName), skip: false };
      return { ...next, matchLabel: matchLabel(next) };
    }));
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
      await confirmGoodsInventorySnapshot({ cutoffDate: inventoryDate, warehouseId, rows: previewRows });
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
      width: 300,
      render: (row) => <Select ariaLabel={`${row.importedGoodsCode} 匹配货品`} disabled={row.skip} onValueChange={(value) => updateGoodsMatch(row.previewRowId, value)} options={goodsOptions} placeholder="请选择 Cogentia 货品" value={row.goodsInput} />
    },
    {
      key: 'matchLabel',
      title: '匹配状态',
      width: 280,
      render: (row) => (
        <div className="warehouse-inventory-import__match-status">
          <StatusBadge label={row.matchLabel} status={!row.goodsId || row.nameMismatch ? 'warning' : 'active'} size="sm" />
          {row.goodsId && row.nameMismatch ? (
            <div className="warehouse-inventory-import__name-comparison">
              <span><small>仓库里的名称</small>{row.importedGoodsName || '—'}</span>
              <span><small>系统里的名称</small>{row.goodsName || '—'}</span>
            </div>
          ) : null}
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
      size="workspace"
      title="导入仓库库存"
    >
      <div className="warehouse-inventory-import">
        <div className="warehouse-inventory-import__controls">
          <label className="warehouse-inventory-import__field"><span>仓库</span><Select ariaLabel="库存所属仓库" onValueChange={(value) => { setWarehouseId(value); setPreviewRows([]); }} options={warehouseOptions} placeholder="请选择仓库" value={warehouseId} /></label>
          <label className="warehouse-inventory-import__field"><span>库存日期</span><DatePicker ariaLabel="库存日期" onValueChange={(value) => { setInventoryDate(value); setPreviewRows([]); }} value={inventoryDate} /></label>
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
              <Button disabled={!warehouseId} leadingIcon={<FileUp aria-hidden size={16} />} loading={busy === 'preview'} loadingLabel="正在检查" onClick={() => inputRef.current?.click()} variant="primary">
                选择 CSV / XLSX
              </Button>
              <span className="ds-value ds-value--muted">{fileName || '尚未选择文件'}</span>
            </div>
          </div>
        </div>
        <div className="warehouse-inventory-import__notice">
          {message ? <FeedbackNotice tone={/失败|缺少|还有|未匹配/.test(message) ? 'warning' : 'info'}>{message}</FeedbackNotice> : null}
        </div>
        {previewRows.length > 0 ? (
          <div className="warehouse-inventory-import__preview ds-scrollarea">
            <DataTable columns={columns} density="compact" emptyState={{ title: '暂无待导入行' }} preferenceKey="inventory.goods-import-preview" rowKey="previewRowId" rows={previewRows} />
          </div>
        ) : <div className="warehouse-inventory-import__preview" />}
        <div className="warehouse-inventory-import__actions">
          <span className="ds-value ds-value--muted">确认后将替换所选仓库在该日期的整份货品库存快照。</span>
          <Button disabled={includedCount === 0 || unresolvedCount > 0} loading={busy === 'confirm'} loadingLabel="正在导入" onClick={() => void submitImport()} variant="primary">
            {unresolvedCount > 0 ? `还有 ${unresolvedCount} 行待匹配` : `确认导入 ${includedCount} 行`}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
