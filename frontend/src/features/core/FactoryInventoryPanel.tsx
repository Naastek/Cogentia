import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Building2, FileUp, PencilLine, Plus, Trash2 } from 'lucide-react';
import {
  Button,
  Checkbox,
  Combobox,
  ConfirmDialog,
  DataTable,
  DatePicker,
  Input,
  MoneyText,
  Modal,
  OperationNotification,
  Select,
  StatusBadge,
  SummaryPanel,
  SummaryMetric,
  SummaryRow,
  SummaryFact,
  Textarea,
  type Column,
  type SortState
} from '@ds';
import { hasAnyPermission, usePermission } from '@lib/permission';
import { businessDateInShanghai } from '@lib/businessDate';
import {
  archiveFactory,
  confirmFactoryInventorySnapshot,
  createFactory,
  listFactories,
  listFactoryInventorySnapshots,
  previewFactoryInventorySnapshot,
  updateFactory,
  type FactoryInput,
  type FactoryRecord
} from '../../api/services/inventory';
import type { ProductListRecord, ProductTableRow } from '../../api/services/products';
import { getApiErrorMessage } from '../../api/errorGuidance';
import './FactoryInventoryPanel.css';

type FactoryFormMode = 'create' | 'edit' | null;
type FactorySnapshotRow = ProductTableRow & { factoryRowKey: string };
type FactoryImportPreviewContext = { factoryId: string; cutoffDate: string; pasteText: string };

const emptyFactory: FactoryInput = { name: '', code: '', status: '启用', region: '', materialScope: '原料、包材、成品' };

function statusLabel(status: unknown) {
  if (status === 'archived' || status === '已归档') return '已归档';
  if (status === '停用') return '停用';
  if (status === '启用') return '启用';
  return '未知';
}

function statusSemantic(status: unknown): 'active' | 'disabled' | 'archived' | 'unknown' {
  const label = statusLabel(status);
  if (label === '启用') return 'active';
  if (label === '停用') return 'disabled';
  if (label === '已归档') return 'archived';
  return 'unknown';
}

function tone(message: string): 'success' | 'warning' | 'error' | 'info' {
  if (/失败|错误|没有权限|不存在/.test(message)) return 'error';
  if (/未匹配|请先|还有/.test(message)) return 'warning';
  if (/已保存|已归档|已确认|检查完成/.test(message)) return 'success';
  return 'info';
}

export function FactoryInventoryPanel({ products }: { products: ProductListRecord[] }) {
  const canManage = usePermission('inventory.manage');
  const canViewCost = hasAnyPermission(['product.field.view', 'cost.field.view']);
  const canViewPrice = hasAnyPermission(['product.field.view', 'price.field.view']);
  const [factories, setFactories] = useState<FactoryRecord[]>([]);
  const [showArchived, setShowArchived] = useState(false);
  const [selectedFactoryId, setSelectedFactoryId] = useState('');
  const [cutoffDate, setCutoffDate] = useState(businessDateInShanghai);
  const [rows, setRows] = useState<FactorySnapshotRow[]>([]);
  const [previewRows, setPreviewRows] = useState<ProductTableRow[]>([]);
  const [pasteText, setPasteText] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [snapshotError, setSnapshotError] = useState<string | null>(null);
  const snapshotRequest = useRef(0);
  const [submitting, setSubmitting] = useState<'preview' | 'confirm' | null>(null);
  const importPreviewRequest = useRef(0);
  const importPreviewContext = useRef<FactoryImportPreviewContext | null>(null);
  const confirmationInFlight = useRef(false);
  const [sort, setSort] = useState<SortState>({ field: 'name', direction: 'asc' });
  const [inventorySort, setInventorySort] = useState<SortState>({ field: 'productCode', direction: 'asc' });
  const [formMode, setFormMode] = useState<FactoryFormMode>(null);
  const [form, setForm] = useState<FactoryInput>(emptyFactory);
  const [saving, setSaving] = useState(false);
  const [archiveTarget, setArchiveTarget] = useState<FactoryRecord | null>(null);

  const selectedFactory = factories.find((factory) => factory.id === selectedFactoryId);
  const factoryOptions = factories
    .filter((factory) => statusLabel(factory.status) !== '已归档')
    .map((factory) => ({ label: factory.name, value: factory.id }));
  const productOptions = products
    .filter((product) => product.status !== '归档')
    .map((product) => ({ label: `${product.productCode} ${product.productName}`, value: product.productCode }));

  const reloadFactories = useCallback(async () => {
    const response = await listFactories({ includeArchived: showArchived });
    setFactories(response.data);
    setSelectedFactoryId((current) => current || response.data.find((factory) => statusLabel(factory.status) !== '已归档')?.id || '');
  }, [showArchived]);

  const reloadSnapshots = useCallback(async () => {
    const requestId = ++snapshotRequest.current;
    setSnapshotError(null);
    if (!selectedFactoryId) {
      setRows([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const response = await listFactoryInventorySnapshots({ cutoffDate, factoryId: selectedFactoryId });
      if (requestId !== snapshotRequest.current) return;
      setRows(response.data.map((row, index) => ({ ...row, factoryRowKey: String(row.id ?? `${selectedFactoryId}-${row.productId ?? index}`) })) as FactorySnapshotRow[]);
    } catch (error) {
      if (requestId !== snapshotRequest.current) return;
      setSnapshotError('库存快照加载失败，统计不可用');
      setRows([]);
      setMessage(`工厂库存加载失败：${getApiErrorMessage(error, '请检查权限后重试。')}`);
    } finally {
      if (requestId === snapshotRequest.current) setLoading(false);
    }
  }, [cutoffDate, selectedFactoryId]);

  useEffect(() => {
    void reloadFactories().catch((error) => setMessage(`工厂资料加载失败：${getApiErrorMessage(error, '请稍后重试。')}`));
  }, [reloadFactories]);

  useEffect(() => {
    void reloadSnapshots();
  }, [reloadSnapshots]);

  const summary = useMemo(() => ({
    productCount: new Set(rows.map((row) => String(row.productId ?? '')).filter(Boolean)).size,
    batchCount: rows.length,
    quantity: rows.reduce((sum, row) => sum + Number(row.quantity ?? row.pieceQuantity ?? 0), 0),
    costValue: rows.reduce((sum, row) => sum + (typeof (row.costValue ?? row.remainingValue) === 'number' ? Number(row.costValue ?? row.remainingValue) : 0), 0),
    unknownCostValueRows: rows.filter((row) => typeof (row.costValue ?? row.remainingValue) !== 'number').length,
    salesValue: rows.reduce((sum, row) => sum + (typeof row.salesPriceValue === 'number' ? row.salesPriceValue : 0), 0),
    unknownSalesValueRows: rows.filter((row) => typeof row.salesPriceValue !== 'number').length
  }), [rows]);
  const stockContext = loading ? '正在读取库存快照…' : snapshotError ? snapshotError : !selectedFactory
    ? '选择工厂仓库后查看指定日期的库存快照。'
    : rows.length > 0
      ? `${cutoffDate} 快照 · ${summary.batchCount} 个批次；成本与销售价均按当前有效产品版本计算。`
      : selectedFactory.latestInventoryDate
        ? `所选日期暂无快照；最近库存快照为 ${selectedFactory.latestInventoryDate}。`
        : '该工厂尚无库存快照。';

  const factoryColumns: Column<FactoryRecord>[] = [
    { key: 'name', sortable: true, title: '工厂仓库名称' },
    { key: 'code', sortable: true, title: '仓库编号' },
    { key: 'region', sortable: true, title: '区域' },
    { key: 'materialScope', sortable: true, title: '库存范围' },
    { key: 'productCount', sortable: true, title: '物料数', type: 'quantity' },
    { key: 'latestInventoryDate', sortable: true, title: '最近库存日' },
    { key: 'status', sortable: true, title: '状态', render: (row) => <StatusBadge label={statusLabel(row.status)} status={statusSemantic(row.status)} size="sm" /> },
    {
      key: 'actions',
      reorderable: false,
      title: '操作',
      render: (row) => (
        <div className="factory-inventory__row-actions">
          <Button onClick={() => setSelectedFactoryId(row.id)} variant="secondary">查看库存</Button>
          {canManage && statusLabel(row.status) !== '已归档' ? (
            <>
              <Button leadingIcon={<PencilLine aria-hidden size={15} />} onClick={() => { setSelectedFactoryId(row.id); setForm({ name: row.name, code: row.code, status: row.status === '停用' ? '停用' : '启用', region: row.region ?? '', materialScope: row.materialScope ?? '' }); setFormMode('edit'); }} variant="ghost">编辑</Button>
              <Button leadingIcon={<Trash2 aria-hidden size={15} />} onClick={() => setArchiveTarget(row)} variant="danger">归档</Button>
            </>
          ) : null}
        </div>
      )
    }
  ];

  const inventoryColumns: Column<FactorySnapshotRow>[] = [
    { key: 'productCode', sortable: true, title: '产品编码' },
    { key: 'productName', sortable: true, title: '产品 / 物料' },
    { key: 'materialType', sortable: true, title: '物料类型' },
    { key: 'quantity', sortable: true, title: '库存数量', type: 'quantity' },
    { key: 'unit', sortable: true, title: '单位' },
    { key: 'batchNo', sortable: true, title: '批次' },
    { key: 'expiryDate', sortable: true, title: '有效期' },
    { key: 'currentCost', sensitive: !canViewCost, sortable: true, title: '单位成本', type: 'money' },
    { key: 'costValue', sensitive: !canViewCost, sortable: true, title: '成本货值', type: 'money' },
    { key: 'currentSalesPrice', sensitive: !canViewPrice, sortable: true, title: '销售单价', type: 'money' },
    { key: 'salesPriceValue', sensitive: !canViewPrice, sortable: true, title: '销售价货值', type: 'money' },
    { key: 'remark', title: '备注' },
    { key: 'status', sortable: true, title: '状态', type: 'status' }
  ];

  async function saveFactory() {
    setSaving(true);
    try {
      const response = formMode === 'edit' && selectedFactoryId ? await updateFactory(selectedFactoryId, form) : await createFactory(form);
      setFormMode(null);
      setMessage(`${response.data.name} 已保存。`);
      await reloadFactories();
      setSelectedFactoryId(response.data.id);
    } catch (error) {
      setMessage(`工厂仓库保存失败：${getApiErrorMessage(error, '请检查名称和编号。')}`);
    } finally {
      setSaving(false);
    }
  }

  async function handleArchive(factory: FactoryRecord) {
    setSaving(true);
    try {
      await archiveFactory(factory.id);
      setArchiveTarget(null);
      setMessage(`${factory.name} 已归档，历史库存仍可追溯。`);
      await reloadFactories();
    } catch (error) {
      setMessage(`工厂仓库归档失败：${getApiErrorMessage(error, '请稍后重试。')}`);
    } finally {
      setSaving(false);
    }
  }

  function parsedRows() {
    return pasteText.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).filter((line) => !line.includes('物料类型') && !line.includes('产品编码')).map((line) => {
      const cells = line.split(/\t|,/).map((cell) => cell.trim());
      return {
        factoryId: selectedFactoryId,
        factoryName: selectedFactory?.name,
        productName: cells[0] ?? '',
        materialType: cells[1] || '其他',
        quantity: cells[2] ?? '',
        unit: cells[3] || '件',
        batchNo: cells[4] ?? '',
        expiryDate: cells[5] ?? '',
        remark: cells[6] ?? ''
      };
    });
  }

  function currentImportContext(): FactoryImportPreviewContext {
    return { factoryId: selectedFactoryId, cutoffDate, pasteText };
  }

  function importContextMatches(context: FactoryImportPreviewContext) {
    return context.factoryId === selectedFactoryId && context.cutoffDate === cutoffDate && context.pasteText === pasteText;
  }

  function invalidateImportPreview(reason = '导入内容、工厂或截止日期已变更，请重新检查数据。') {
    importPreviewRequest.current += 1;
    importPreviewContext.current = null;
    setPreviewRows([]);
    setSubmitting((current) => current === 'preview' ? null : current);
    setMessage(reason);
  }

  function changeImportPasteText(value: string) {
    if (value === pasteText) return;
    invalidateImportPreview();
    setPasteText(value);
  }

  function changeImportFactory(value: string) {
    if (value === selectedFactoryId) return;
    invalidateImportPreview();
    setSelectedFactoryId(value);
  }

  function changeImportCutoffDate(value: string) {
    if (value === cutoffDate) return;
    invalidateImportPreview();
    setCutoffDate(value);
  }

  async function previewImport() {
    if (!selectedFactoryId) return setMessage('请先选择工厂仓库。');
    if (!pasteText.trim()) return setMessage('请先粘贴工厂仓库库存数据。');
    if (submitting === 'confirm') return;
    const context = currentImportContext();
    const requestId = ++importPreviewRequest.current;
    importPreviewContext.current = null;
    setPreviewRows([]);
    setSubmitting('preview');
    try {
      const response = await previewFactoryInventorySnapshot({ cutoffDate, rows: parsedRows() });
      if (requestId !== importPreviewRequest.current || !importContextMatches(context)) return;
      const nextRows = Array.isArray(response.data.rows) ? response.data.rows as ProductTableRow[] : [];
      setPreviewRows(nextRows.map((row, index) => ({ ...row, previewRowId: `${row.factoryId}-${row.reportProductName}-${index}`, inventoryProductInput: String(row.productCode ?? ''), skip: false })));
      importPreviewContext.current = context;
      setMessage(`检查完成：共 ${nextRows.length} 行；未匹配产品需指定或跳过。`);
    } catch (error) {
      if (requestId !== importPreviewRequest.current || !importContextMatches(context)) return;
      setPreviewRows([]);
      setMessage(`工厂仓库库存检查失败：${getApiErrorMessage(error, '请检查列格式。')}`);
    } finally {
      if (requestId === importPreviewRequest.current) setSubmitting(null);
    }
  }

  function updatePreviewProduct(rowId: string, value: string) {
    const product = products.find((item) => item.productId === value || item.productCode === value || item.productName === value.trim());
    setPreviewRows((current) => current.map((row) => String(row.previewRowId) !== rowId ? row : product
      ? { ...row, inventoryProductInput: product.productCode, productId: product.productId, productCode: product.productCode, productName: product.productName, matchStatus: 'manual', skip: false }
      : { ...row, inventoryProductInput: value, productId: '', productCode: '', matchStatus: 'unmatched', skip: false }));
  }

  async function confirmImport() {
    if (submitting !== null || confirmationInFlight.current) return;
    const context = importPreviewContext.current;
    if (!context || !importContextMatches(context)) {
      invalidateImportPreview();
      return;
    }
    const confirmedRows = previewRows;
    const unresolved = confirmedRows.filter((row) => row.skip !== true && !String(row.productId ?? '').trim());
    if (unresolved.length) return setMessage(`还有 ${unresolved.length} 行未处理，请指定产品或跳过。`);
    if (!confirmedRows.length) return setMessage('请先检查数据。');
    confirmationInFlight.current = true;
    setSubmitting('confirm');
    try {
      await confirmFactoryInventorySnapshot({ cutoffDate: context.cutoffDate, rows: confirmedRows });
      setPreviewRows([]);
      importPreviewContext.current = null;
      if (importContextMatches(context)) {
        setPasteText('');
        setMessage(`${context.cutoffDate} 工厂仓库库存已确认。`);
      } else {
        setMessage(`${context.cutoffDate} 工厂仓库库存已确认；当前编辑内容未导入，请重新检查数据。`);
      }
      await Promise.all([reloadSnapshots(), reloadFactories()]);
    } catch (error) {
      setMessage(`工厂仓库库存导入失败：${getApiErrorMessage(error, '请检查待导入行和权限。')}`);
    } finally {
      confirmationInFlight.current = false;
      setSubmitting(null);
    }
  }

  return (
    <div className="factory-inventory">
      <OperationNotification message={message} tone={tone(message ?? '')} />
      <section className="factory-inventory__section" aria-labelledby="factory-settings-title">
        <div className="factory-inventory__section-head">
          <div>
            <h2 id="factory-settings-title"><Building2 aria-hidden size={18} /> 工厂仓库</h2>
            <p>工厂作为仓库类型统一管理，这里保留原料、包材和成品库存能力。</p>
          </div>
          <div className="factory-inventory__toolbar">
            <Checkbox checked={showArchived} label="显示已归档" onChange={(event) => setShowArchived(event.target.checked)} />
            {canManage ? <Button leadingIcon={<Plus aria-hidden size={16} />} onClick={() => { setForm(emptyFactory); setFormMode('create'); }} variant="primary">新增工厂仓库</Button> : null}
          </div>
        </div>
        <DataTable columns={factoryColumns} density="compact" emptyState={{ title: '暂无工厂仓库', description: '新增工厂仓库后即可导入原料、包材和成品库存。' }} onSortChange={setSort} preferenceKey="inventory.factories" quickSearch rowKey="id" rows={factories} sort={sort} toolbar={{ columnToggle: true, densityToggle: true }} />
      </section>

      <section className="factory-inventory__section" aria-labelledby="factory-stock-title">
        <div className="factory-inventory__section-head">
          <div>
            <h2 id="factory-stock-title">工厂仓库库存与货值</h2>
          </div>
          <div className="factory-inventory__toolbar">
            <Select ariaLabel="工厂仓库" disabled={submitting === 'confirm'} onValueChange={changeImportFactory} options={factoryOptions} placeholder="选择工厂仓库" value={selectedFactoryId} />
            <DatePicker ariaLabel="工厂仓库库存截止日期" disabled={submitting === 'confirm'} onValueChange={changeImportCutoffDate} value={cutoffDate} />
          </div>
        </div>
        <SummaryPanel
          title="库存摘要"
          primaryKind="identity"
          primaryLabel="工厂仓库"
          primaryValue={selectedFactory?.name ?? '请选择工厂仓库'}
          metrics={<><SummaryMetric label="物料数">{loading || snapshotError ? '—' : summary.productCount}</SummaryMetric><SummaryMetric label="库存数量">{!loading && !snapshotError && rows.length > 0 ? summary.quantity : '—'}</SummaryMetric></>}
          context={cutoffDate ? `截止日期：${cutoffDate}` : '最近库存快照'}
          metadata={<SummaryFact label="统计范围">{snapshotError ? <span className="ds-value ds-value--negative" role="alert">{stockContext}</span> : stockContext}</SummaryFact>}
        >
          <h3>库存货值</h3>
          <SummaryRow label="成本货值" description={!loading && !snapshotError && canViewCost && summary.unknownCostValueRows > 0 ? `${summary.unknownCostValueRows} 个批次无法估值` : undefined}>{canViewCost ? <MoneyText value={!loading && !snapshotError && summary.unknownCostValueRows < rows.length ? summary.costValue : null} /> : '无权限'}</SummaryRow>
          <SummaryRow label="销售价货值" description={!loading && !snapshotError && canViewPrice && summary.unknownSalesValueRows > 0 ? `${summary.unknownSalesValueRows} 个批次无法估值` : undefined}>{canViewPrice ? <MoneyText value={!loading && !snapshotError && summary.unknownSalesValueRows < rows.length ? summary.salesValue : null} /> : '无权限'}</SummaryRow>
        </SummaryPanel>
        <DataTable columns={inventoryColumns} density="compact" emptyState={{ title: selectedFactory ? '暂无工厂仓库库存' : '请选择工厂仓库', description: selectedFactory ? '所选日期还没有库存快照，可在下方直接导入。' : '选择工厂仓库后查看库存与货值。' }} loading={loading} onSortChange={setInventorySort} preferenceKey="inventory.factory-snapshots" quickSearch rowKey="factoryRowKey" rows={rows} sort={inventorySort} toolbar={{ columnToggle: true, densityToggle: true }} />
      </section>

      {canManage ? (
        <section className="factory-inventory__section" aria-labelledby="factory-import-title">
          <div className="factory-inventory__section-head">
            <div><h2 id="factory-import-title"><FileUp aria-hidden size={18} /> 导入工厂仓库库存</h2><p>列顺序：产品/物料名称、物料类型、数量、单位、批次、有效期、备注。</p></div>
          </div>
          <Textarea aria-label="工厂仓库库存导入内容" className="factory-inventory__paste" disabled={submitting === 'confirm'} onChange={(event) => changeImportPasteText(event.target.value)} placeholder="燕麦粉\t原料\t1200\tkg\tRM-2608\t2027-08-01\t待投产" rows={5} value={pasteText} />
          {previewRows.length ? (
            <DataTable columns={[
              { key: 'reportProductName', title: '导入名称' },
              { key: 'materialType', title: '类型' },
              { key: 'quantity', title: '数量', type: 'quantity' },
              { key: 'inventoryProductInput', title: '匹配产品', render: (row) => <Combobox ariaLabel={`${String(row.reportProductName)} 匹配产品`} disabled={submitting === 'confirm'} onChange={(value) => updatePreviewProduct(String(row.previewRowId), value)} options={productOptions} value={String(row.inventoryProductInput ?? '')} /> },
              { key: 'matchStatus', title: '匹配状态', type: 'status' },
              { key: 'skip', title: '处理', render: (row) => <Checkbox checked={row.skip === true} disabled={submitting === 'confirm'} label="跳过" onChange={(event) => setPreviewRows((current) => current.map((item) => item.previewRowId === row.previewRowId ? { ...item, skip: event.target.checked } : item))} /> }
            ]} density="compact" emptyState={{ title: '暂无检查结果' }} preferenceKey="inventory.factory-import-preview" rowKey="previewRowId" rows={previewRows} />
          ) : null}
          <div className="factory-inventory__import-actions">
            <Button disabled={!selectedFactoryId || !pasteText.trim() || submitting === 'confirm'} loading={submitting === 'preview'} onClick={() => void previewImport()} variant="secondary">检查数据</Button>
            <Button disabled={submitting !== null || !previewRows.length || !importPreviewContext.current} loading={submitting === 'confirm'} onClick={() => void confirmImport()} variant="primary">确认导入</Button>
          </div>
        </section>
      ) : null}

      <Modal onOpenChange={(open) => { if (!open && !saving) setFormMode(null); }} open={Boolean(formMode)} title={formMode === 'create' ? '新增工厂仓库' : '编辑工厂仓库'}>
        <div className="factory-inventory__modal-shell">
          <div className="factory-inventory__form ds-scrollarea">
            <label><span>工厂仓库名称</span><Input aria-label="工厂仓库名称" onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))} value={form.name} /></label>
            <label><span>仓库编号</span><Input aria-label="工厂仓库编号" disabled={formMode === 'edit'} onChange={(event) => setForm((current) => ({ ...current, code: event.target.value }))} value={form.code ?? ''} /></label>
            <label><span>区域</span><Input aria-label="工厂区域" onChange={(event) => setForm((current) => ({ ...current, region: event.target.value }))} value={form.region ?? ''} /></label>
            <label><span>库存范围</span><Input aria-label="工厂库存范围" onChange={(event) => setForm((current) => ({ ...current, materialScope: event.target.value }))} value={form.materialScope ?? ''} /></label>
            <label><span>状态</span><Select ariaLabel="工厂状态" onValueChange={(value) => setForm((current) => ({ ...current, status: value as '启用' | '停用' }))} options={[{ label: '启用', value: '启用' }, { label: '停用', value: '停用' }]} value={String(form.status ?? '启用')} /></label>
          </div>
          <div className="factory-inventory__modal-footer"><Button disabled={saving} onClick={() => setFormMode(null)} variant="secondary">取消</Button><Button disabled={!form.name.trim()} loading={saving} onClick={() => void saveFactory()} variant="primary">保存工厂仓库</Button></div>
        </div>
      </Modal>
      <ConfirmDialog
        confirmText="确认归档"
        description={`归档工厂仓库“${archiveTarget?.name ?? ''}”后不可继续导入，但历史库存和货值仍会保留。`}
        loading={saving}
        onCancel={() => setArchiveTarget(null)}
        onConfirm={() => { if (archiveTarget) void handleArchive(archiveTarget); }}
        open={Boolean(archiveTarget)}
        risk="danger"
        title="归档工厂仓库"
      />
    </div>
  );
}
