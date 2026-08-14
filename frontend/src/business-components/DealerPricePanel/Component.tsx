import { useEffect, useMemo, useState } from 'react';
import {
  Button,
  ConfirmDialog,
  DataTable,
  DatePicker,
  EmptyState,
  ErrorState,
  FeedbackNotice,
  FormField,
  Input,
  LoadingState,
  Modal,
  MoneyText,
  Select,
  StatusBadge,
  notification
} from '@ds';
import type { Column } from '@ds';
import { beginAppOperation, notifyApiError } from '../../app/feedbackAdapter';
import { getApiErrorMessage } from '../../api/errorGuidance';
import { usePermission } from '@lib/permission';
import {
  archiveDealerPrice,
  checkDealerPriceWorkbook,
  confirmDealerPriceWorkbook,
  createDealerPrice,
  listDealerPrices,
  type DealerPriceImportIssue,
  type DealerPriceImportResult,
  type DealerPriceRecord
} from '../../api/services/salesData';
import { listSalesUnits, type ProductTableRow } from '../../api/services/products';
import './styles.css';

type PriceForm = {
  salesUnitId: string;
  priceDecimal: string;
  effectiveFrom: string;
  effectiveTo: string;
  reason: string;
};

type FormErrors = Partial<Record<keyof PriceForm, string>>;
type ImportIssueRow = DealerPriceImportIssue & { id: string; kind: '冲突' | '错误' };

const emptyForm: PriceForm = { salesUnitId: '', priceDecimal: '', effectiveFrom: '', effectiveTo: '', reason: '' };

function exactCents(value: string) {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match) return null;
  const cents = Number(BigInt(match[1]) * 100n + BigInt((match[2] ?? '').padEnd(2, '0') || '0'));
  return Number.isSafeInteger(cents) && cents > 0 ? cents : null;
}

function displaySalesUnit(row: ProductTableRow) {
  return {
    id: String(row.salesUnitId ?? row.id ?? ''),
    code: String(row.salesUnitCode ?? row.salesUnitId ?? row.id ?? ''),
    name: String(row.name ?? row.salesUnitCode ?? row.salesUnitId ?? '')
  };
}

function validatePriceForm(form: PriceForm): FormErrors {
  return {
    salesUnitId: form.salesUnitId ? undefined : '请选择商品。',
    priceDecimal: exactCents(form.priceDecimal) === null ? '价格须大于 0，且最多保留两位小数。' : undefined,
    effectiveFrom: form.effectiveFrom ? undefined : '请选择生效日期。',
    reason: form.reason.trim() ? undefined : '请填写价格原因。'
  };
}

function hasFormErrors(errors: FormErrors) {
  return Object.values(errors).some(Boolean);
}

export function DealerPricePanel({ shopId, shopType, futureWriteApis = false }: { shopId: string; shopType: string; futureWriteApis?: boolean }) {
  const canManage = usePermission('dealerPrice.manage');
  const [prices, setPrices] = useState<DealerPriceRecord[]>([]);
  const [salesUnits, setSalesUnits] = useState<ProductTableRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadVersion, setReloadVersion] = useState(0);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState<PriceForm>(emptyForm);
  const [formErrors, setFormErrors] = useState<FormErrors>({});
  const [archiveTarget, setArchiveTarget] = useState<DealerPriceRecord | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importFileError, setImportFileError] = useState<string | undefined>();
  const [importResult, setImportResult] = useState<DealerPriceImportResult | null>(null);
  const [importing, setImporting] = useState(false);
  const [confirmImportOpen, setConfirmImportOpen] = useState(false);

  function updateFormField<Field extends keyof PriceForm>(field: Field, value: PriceForm[Field]) {
    setForm((current) => ({ ...current, [field]: value }));
    setFormErrors((current) => ({ ...current, [field]: undefined }));
  }

  useEffect(() => {
    if (!shopId || shopType !== 'dealer') {
      setPrices([]);
      setSalesUnits([]);
      setLoading(false);
      setError(null);
      return undefined;
    }
    let mounted = true;
    setLoading(true);
    setError(null);
    void Promise.all([listDealerPrices(shopId), canManage ? listSalesUnits() : Promise.resolve({ data: [] as ProductTableRow[] })])
      .then(([priceResponse, salesUnitResponse]) => {
        if (!mounted) return;
        setPrices(priceResponse.data);
        setSalesUnits(salesUnitResponse.data.filter((row) => row.status === '启用' || row.status === 'active'));
      })
      .catch((loadError) => {
        if (mounted) setError(getApiErrorMessage(loadError, '经销商货品价格加载失败，请稍后重试。'));
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [canManage, reloadVersion, shopId, shopType]);

  const rows = useMemo(
    () => prices.map((price) => ({
      ...price,
      effectiveRange: `${price.effectiveFrom} 至 ${price.effectiveTo ?? '长期'}`,
      versionLabel: `V${price.version}`,
      statusLabel: price.status === 'active' ? '启用' : '已归档',
      displayReason: price.status === 'archived' && price.archiveReason ? `${price.reason}；归档：${price.archiveReason}` : price.reason,
      actions: ''
    })),
    [prices]
  );

  const columns: Array<Column<(typeof rows)[number]>> = [
    { key: 'salesUnitCode', title: '货品编号', sortable: true, width: 120 },
    { key: 'salesUnitName', title: '货品名称', sortable: true },
    {
      key: 'priceCents',
      title: '价格',
      sortable: true,
      width: 110,
      render: (row) => row.priceCents === null ? <span className="ds-value ds-value--muted">已脱敏</span> : <MoneyText value={row.priceCents / 100} />
    },
    { key: 'effectiveRange', title: '生效区间', width: 190 },
    {
      key: 'statusLabel',
      title: '状态',
      width: 90,
      render: (row) => <StatusBadge label={row.statusLabel} size="sm" status={row.status === 'active' ? 'active' : 'locked'} />
    },
    { key: 'versionLabel', title: '版本', width: 70 },
    { key: 'displayReason', title: '原因' },
    ...(canManage && futureWriteApis
      ? ([{
          key: 'actions',
          title: '操作',
          width: 90,
          render: (row) => row.status === 'active' ? <Button disabled={saving} onClick={() => setArchiveTarget(row)}>归档</Button> : null
        }] as Array<Column<(typeof rows)[number]>>)
      : [])
  ];

  async function savePrice() {
    const priceCents = exactCents(form.priceDecimal);
    const nextFormErrors = validatePriceForm(form);
    setFormErrors(nextFormErrors);
    if (hasFormErrors(nextFormErrors) || priceCents === null) return;
    setSaving(true);
    const operation = beginAppOperation('正在保存经销商价格版本', { dedupeKey: `dealer-price:${shopId}:save` });
    try {
      const response = await createDealerPrice(shopId, {
        salesUnitId: form.salesUnitId,
        priceCents,
        effectiveFrom: form.effectiveFrom,
        effectiveTo: form.effectiveTo || null,
        reason: form.reason.trim()
      });
      setPrices((current) => [response.data, ...current]);
      setEditing(false);
      setForm(emptyForm);
      setFormErrors({});
      operation.update({ message: '经销商价格版本已保存', tone: 'success' });
    } catch (saveError) {
      operation.dismiss();
      notifyApiError(saveError, '经销商价格版本保存失败。', { dedupeKey: `dealer-price:${shopId}:save` });
    } finally {
      setSaving(false);
    }
  }

  async function archivePrice(priceId: string) {
    setSaving(true);
    const operation = beginAppOperation('正在归档经销商价格版本', { dedupeKey: `dealer-price:${priceId}:archive` });
    try {
      const response = await archiveDealerPrice(priceId, '手工归档');
      setPrices((current) => current.map((price) => price.id === priceId ? response.data : price));
      setArchiveTarget(null);
      operation.update({ message: '经销商价格版本已归档', tone: 'success' });
    } catch (archiveError) {
      operation.dismiss();
      notifyApiError(archiveError, '经销商价格版本归档失败。', { dedupeKey: `dealer-price:${priceId}:archive` });
    } finally {
      setSaving(false);
    }
  }

  async function checkImport() {
    if (!importFile) {
      setImportFileError('请先选择经销商价格表。');
      notification.warning('请先选择经销商价格表。', { dedupeKey: `dealer-price:${shopId}:file` });
      return;
    }
    setImporting(true);
    setImportFileError(undefined);
    setImportResult(null);
    const operation = beginAppOperation('正在检查经销商价格表', { dedupeKey: `dealer-price:${shopId}:check-import` });
    try {
      const response = await checkDealerPriceWorkbook(shopId, importFile);
      setImportResult(response.data);
      operation.update({
        message: response.data.canConfirm ? '价格表检查通过，可以确认导入。' : '价格表检查完成，请先处理冲突或错误。',
        tone: response.data.canConfirm ? 'success' : 'warning'
      });
    } catch (checkError) {
      operation.dismiss();
      notifyApiError(checkError, '经销商价格表检查失败。', { dedupeKey: `dealer-price:${shopId}:check-import` });
    } finally {
      setImporting(false);
    }
  }

  async function confirmImport() {
    if (!importResult || importResult.status !== 'checked' || !importResult.canConfirm) return;
    setImporting(true);
    const operation = beginAppOperation('正在导入经销商价格表', { dedupeKey: `dealer-price:${importResult.batchId}:confirm` });
    try {
      const response = await confirmDealerPriceWorkbook(importResult.batchId);
      setImportResult(response.data);
      const refreshed = await listDealerPrices(shopId);
      setPrices(refreshed.data);
      setConfirmImportOpen(false);
      setImportOpen(false);
      setImportFile(null);
      setImportFileError(undefined);
      operation.update({ message: '经销商价格表已导入', tone: 'success' });
    } catch (confirmError) {
      operation.dismiss();
      notifyApiError(confirmError, '经销商价格表导入失败。', { dedupeKey: `dealer-price:${importResult.batchId}:confirm` });
    } finally {
      setImporting(false);
    }
  }

  if (shopType !== 'dealer') {
    return (
      <section aria-label="经销商货品价格" className="dealer-price-panel">
        <EmptyState title="仅经销商店铺维护货品价格" description="自营店铺销售额按仓库销售额字段规则计算。" />
      </section>
    );
  }

  const importIssueRows: ImportIssueRow[] = importResult ? [
    ...importResult.conflicts.map((issue, index) => ({ ...issue, id: `conflict-${index}-${issue.rowNo}`, kind: '冲突' as const })),
    ...importResult.errors.map((issue, index) => ({ ...issue, id: `error-${index}-${issue.rowNo}`, kind: '错误' as const }))
  ] : [];

  return (
    <section aria-label="经销商货品价格" className="dealer-price-panel">
      <div className="dealer-price-panel__header">
        <div>
          <h2>经销商货品价格</h2>
          <p className="ds-value ds-value--muted">价格按左闭右开生效区间匹配；历史版本只归档、不删除。</p>
        </div>
        {canManage && futureWriteApis ? (
          <div className="dealer-price-panel__header-actions">
            <Button disabled={editing || saving || importing} onClick={() => {
              setImportOpen(true);
              setImportFile(null);
              setImportFileError(undefined);
              setImportResult(null);
              setConfirmImportOpen(false);
            }}>导入价格表</Button>
            <Button disabled={editing || saving || importing} onClick={() => {
              setEditing(true);
              setFormErrors({});
            }} variant="primary">新增价格版本</Button>
          </div>
        ) : null}
      </div>

      {canManage && !futureWriteApis ? (
        <FeedbackNotice title="经销商价格写入尚未开放" tone="warning">
          当前仅可查看；通过上线验收并开启未来写能力后才能新增或归档。
        </FeedbackNotice>
      ) : null}

      {editing ? (
        <div className="dealer-price-panel__form">
          {hasFormErrors(formErrors) ? (
            <FeedbackNotice title="请修正价格版本信息" tone="error">
              请填写货品、精确到分且大于 0 的价格、生效日期和价格原因。
            </FeedbackNotice>
          ) : null}
          <FormField error={formErrors.salesUnitId} label="货品" required>
            <Select
              ariaLabel="货品"
              onValueChange={(salesUnitId) => updateFormField('salesUnitId', salesUnitId)}
              options={salesUnits.map((row) => {
                const unit = displaySalesUnit(row);
                return { label: `${unit.code} / ${unit.name}`, value: unit.id };
              })}
              placeholder="请选择货品"
              value={form.salesUnitId}
            />
          </FormField>
          <FormField error={formErrors.priceDecimal} label="价格（元）" required>
            <Input aria-label="价格（元）" inputMode="decimal" onChange={(event) => updateFormField('priceDecimal', event.target.value)} value={form.priceDecimal} />
          </FormField>
          <FormField error={formErrors.effectiveFrom} label="生效日期" required>
            <DatePicker ariaLabel="生效日期" invalid={Boolean(formErrors.effectiveFrom)} onValueChange={(value) => updateFormField('effectiveFrom', value)} value={form.effectiveFrom} />
          </FormField>
          <FormField label="结束日期（可选）">
            <DatePicker ariaLabel="结束日期（可选）" min={form.effectiveFrom || undefined} onValueChange={(value) => updateFormField('effectiveTo', value)} value={form.effectiveTo} />
          </FormField>
          <FormField className="dealer-price-panel__reason" error={formErrors.reason} label="价格原因" required>
            <Input aria-label="价格原因" onChange={(event) => updateFormField('reason', event.target.value)} value={form.reason} />
          </FormField>
          <div className="dealer-price-panel__form-actions">
            <Button loading={saving} loadingLabel="正在保存" onClick={() => void savePrice()} variant="primary">保存价格版本</Button>
            <Button disabled={saving} onClick={() => {
              setEditing(false);
              setFormErrors({});
            }}>取消</Button>
          </div>
        </div>
      ) : null}

      <Modal
        onOpenChange={(open) => {
          if (!open && !importing) {
            setImportOpen(false);
            setConfirmImportOpen(false);
          }
        }}
        open={importOpen}
        title="导入经销商价格表"
      >
        <div className="dealer-price-panel__import-modal">
          <div className="dealer-price-panel__import-heading">
            <div>
              <h2>导入经销商价格表</h2>
              <p>仅接受货品编号、经销商单价、生效日期、失效日期、修改原因五列。</p>
            </div>
            <Button aria-label="关闭导入经销商价格表" disabled={importing} onClick={() => setImportOpen(false)}>关闭</Button>
          </div>
          <FormField className="dealer-price-panel__file" error={importFileError} label="选择价格表" required>
            <Input accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" aria-label="选择价格表" disabled={importing} onChange={(event) => {
              setImportFile(event.target.files?.[0] ?? null);
              setImportFileError(undefined);
              setImportResult(null);
            }} type="file" />
          </FormField>
          {importResult ? (
            <div className="dealer-price-panel__import-result">
              <div aria-label="导入检查统计" className="dealer-price-panel__import-counts">
                <span>新增 {importResult.summary.additions}</span>
                <span>调价 {importResult.summary.priceChanges}</span>
                <span>停用 {importResult.summary.deactivations}</span>
                <span>冲突 {importResult.summary.conflicts}</span>
                <span>错误 {importResult.summary.errors}</span>
              </div>
              {importIssueRows.length > 0 ? (
                <>
                  <FeedbackNotice title="导入检查发现问题" tone="warning">
                    请先处理冲突或错误，再重新检查价格表。
                  </FeedbackNotice>
                  <DataTable
                    columns={[
                      { key: 'kind', title: '类型', width: 80 },
                      { key: 'rowNo', title: '行', width: 64 },
                      { key: 'skuCode', title: '货品编号', width: 140 },
                      { key: 'effectiveFrom', title: '生效日期', width: 130 },
                      { key: 'message', title: '问题' }
                    ]}
                    density="compact"
                    emptyState={{ title: '没有导入问题' }}
                    preferenceKey="sales-ops.dealer-price-import-issues"
                    rowKey="id"
                    rows={importIssueRows}
                  />
                </>
              ) : (
                <StatusBadge label="服务器检查通过" status="success" />
              )}
            </div>
          ) : null}
          <div className="dealer-price-panel__import-actions">
            <Button disabled={!importFile || importing} loading={importing && !confirmImportOpen} loadingLabel="正在检查" onClick={() => void checkImport()}>检查文件</Button>
            <Button disabled={importing || !importResult || importResult.status !== 'checked' || !importResult.canConfirm} onClick={() => setConfirmImportOpen(true)} variant="primary">确认导入</Button>
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        confirmText="确认导入"
        description={importResult ? `将导入检查批次 ${importResult.batchId}，并写入新的经销商价格版本。` : undefined}
        loading={importing && confirmImportOpen}
        onCancel={() => setConfirmImportOpen(false)}
        onConfirm={() => void confirmImport()}
        open={confirmImportOpen}
        title="确认导入经销商价格表"
      />

      <ConfirmDialog
        confirmText="归档价格版本"
        description={archiveTarget ? `将归档 ${archiveTarget.salesUnitCode} 的当前价格版本；历史记录会保留且不可恢复为当前版本。` : undefined}
        loading={saving && archiveTarget !== null}
        onCancel={() => setArchiveTarget(null)}
        onConfirm={() => archiveTarget && void archivePrice(archiveTarget.id)}
        open={archiveTarget !== null}
        risk="danger"
        title="归档经销商价格版本"
      />

      {loading ? <LoadingState label="正在加载经销商货品价格" skeleton={{ rows: 3, variant: 'table' }} /> : error ? (
        <ErrorState description={error} errorCode="DEALER_PRICES_LOAD_FAILED" onRetry={() => setReloadVersion((version) => version + 1)} />
      ) : (
        <DataTable columns={columns} density="compact" emptyState={{ title: '尚未配置经销商货品价格', description: '新增价格版本后，系统会按订单付款日期匹配店铺与货品价格。' }} preferenceKey="sales-ops.dealer-prices" rowKey="id" rows={rows} toolbar={{ densityToggle: true }} />
      )}
    </section>
  );
}
