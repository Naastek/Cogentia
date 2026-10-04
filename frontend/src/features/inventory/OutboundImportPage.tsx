import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Icons } from '@ds';
import { useProvideAiInsightsContext } from '@bc';
import { ActionGroup, AppShell, Button, Checkbox, ConfirmDialog, DataTable, DatePicker, DetailDrawer, Disclosure, EmptyState, ErrorState, FeedbackNotice, FilePicker, FormField, Input, LoadingState, NoPermissionState, OperationNotification, PageHeader, SectionHeader, Select, SegmentedControl, StatusBadge, WorkflowSteps, notification } from '@ds';
import type { Column } from '@ds';
import { getRuntimePermissions, hasAnyPermission } from '@lib/permission';
import { businessDateInShanghai } from '@lib/businessDate';
import { useUnsavedChangesWarning } from '@lib/navigation/useUnsavedChangesWarning';
import { useNavigationGuard, type PendingNavigation } from '@lib/navigation/useNavigationGuard';
import { appNavCenters, type RouteDefinition } from '../../app/routes';
import { beginAppOperation, notifyApiError } from '../../app/feedbackAdapter';
import { ApiError } from '../../api/client';
import { getApiErrorMessage } from '../../api/errorGuidance';
import {
  getWarehouseImportTemplateBinding,
  updateWarehouseImportTemplate,
  type WarehouseImportTemplateBinding
} from '../../api/services/importTemplates';
import {
  archiveOutboundImportSourceFile,
  confirmOutboundImport,
  getOutboundImportBatch,
  inspectOutboundImportFile,
  previewOutboundImportFile,
  type OutboundImportFieldKey,
  type OutboundWorkbookInspection,
  type OutboundImportPreview,
  type OutboundValidationError
} from '../../api/services/outbound';
import { listWarehouses, type WarehouseRecord } from '../../api/services/inventory';
import { listSalesUnitWarehouseCodeMappings, type SalesUnitWarehouseCodeMappingRecord } from '../../api/services/products';
import {
  listWarehouseShopMappings,
  type WarehouseShopMappingRecord
} from '../../api/services/platformShops';
import './OutboundPages.css';

type MappingTabKey = 'sku' | 'shop' | 'warehouse';

const OUTBOUND_BACKGROUND_POLL_INTERVAL_MS = 500;
const OUTBOUND_BACKGROUND_POLL_LIMIT = 2_400;

function outboundBatchIsRunning(batch: OutboundImportPreview) {
  return batch.status === 'processing' || batch.status === 'confirming' || batch.status === 'reconciling';
}

function confirmationResponseIsUncertain(error: unknown) {
  return !(error instanceof ApiError) || error.status === 408 || error.status >= 500;
}

function sourceFileContentRetired(error: unknown) {
  return error instanceof ApiError && error.status === 410 && error.code === 'OUTBOUND_SOURCE_FILE_CONTENT_RETIRED';
}

function replacementSourceFileId(error: unknown) {
  if (!(error instanceof ApiError) || !error.details || typeof error.details !== 'object') return '';
  const sourceFileId = (error.details as { sourceFileId?: unknown }).sourceFileId;
  return typeof sourceFileId === 'string' ? sourceFileId.trim() : '';
}

async function waitForOutboundBatch(
  initial: OutboundImportPreview,
  onProgress: (batch: OutboundImportPreview) => void,
  cancelled: () => boolean = () => false
): Promise<OutboundImportPreview | null> {
  let batch = initial;
  for (let attempt = 0; attempt < OUTBOUND_BACKGROUND_POLL_LIMIT; attempt += 1) {
    onProgress(batch);
    if (batch.processing?.stage === 'failed') {
      throw new ApiError(
        409,
        batch.processing.errorCode ?? 'OUTBOUND_IMPORT_BACKGROUND_FAILED',
        batch.processing.errorMessage ?? '后台处理失败，请刷新后重试。',
        batch.processing.remarkCount !== undefined ? { remarkCount: batch.processing.remarkCount } : undefined
      );
    }
    if (!outboundBatchIsRunning(batch)) return batch;
    await new Promise((resolve) => window.setTimeout(resolve, OUTBOUND_BACKGROUND_POLL_INTERVAL_MS));
    if (cancelled()) return null;
    batch = (await getOutboundImportBatch(batch.batchId)).data;
  }
  throw new ApiError(408, 'OUTBOUND_IMPORT_BACKGROUND_TIMEOUT', '后台任务仍在继续，请稍后从导入记录中恢复查看。');
}
type PreviewInput = Parameters<typeof previewOutboundImportFile>[0];

type ImportWriteMode = 'incremental' | 'replace_month' | 'replace_scope';
type ImportScopeMode = 'month_range' | 'exact_date';
type ValidationProblemRow = OutboundValidationError & Record<string, unknown> & { id: string };

function monthEnd(month: string) {
  if (!/^\d{4}-\d{2}$/.test(month)) return '';
  const [year, monthNumber] = month.split('-').map(Number);
  const day = new Date(Date.UTC(year!, monthNumber!, 0)).getUTCDate();
  return `${month}-${String(day).padStart(2, '0')}`;
}

interface ShopMappingRow extends Record<string, unknown> {
  id: string;
  sourceShopValue: string;
  warehouseName: string;
  systemShop: string;
  systemShopCode: string;
  platform: string;
  status: string;
}

const mappingTabOptions = [
  { label: '货品编号匹配', value: 'sku' },
  { label: '店铺匹配', value: 'shop' },
  { label: '仓库匹配', value: 'warehouse' }
];

const importFieldDefinitions: Array<{ key: OutboundImportFieldKey; label: string; description: string; required?: boolean }> = [
  { key: 'systemOrderNo', label: '系统单号', description: '与明细子单号、货品编号共同定位唯一明细', required: true },
  { key: 'sourceSubOrderNo', label: '明细子单号', description: '与系统单号、货品编号共同定位唯一明细', required: true },
  { key: 'sourceDocumentNo', label: 'CK 单号', description: '仅用于出库单分组与人工核对，不作为明细唯一标识' },
  { key: 'shopName', label: '店铺', description: '用于识别系统店铺；缺失不阻断导入' },
  { key: 'skuCode', label: '货品编号', description: '用于匹配货品主数据', required: true },
  { key: 'quantity', label: '出库数量', description: '进入销量统计', required: true },
  { key: 'orderNo', label: '订单号', description: '原表核对字段，不作为唯一标识' },
  { key: 'shippedAt', label: '出库日期', description: '决定数据月份与锁账范围', required: true },
  { key: 'productName', label: '货品名称', description: '辅助核对，可不匹配' },
  { key: 'expressNo', label: '快递单号', description: '原表核对字段；缺失时留空并继续导入' },
  { key: 'paidAt', label: '付款日期', description: '用于销售时间核对，可不匹配' },
  { key: 'salesAmount', label: '销售金额', description: '选填；未识别时原表仍完整保留，金额留空' },
  { key: 'shippingAddress', label: '合并地域', description: '包含省市区的合并地址列，系统将自动解析并标准化' },
  { key: 'shippingProvince', label: '收货省份', description: '独立省份列，系统将自动标准化识别' },
  { key: 'shippingCity', label: '收货城市', description: '独立城市列，系统将结合省份自动识别' },
  { key: 'shippingDistrict', label: '收货区县', description: '结构化区县列，用于精确到区县' }
];

const regionFieldOrder: OutboundImportFieldKey[] = ['shippingProvince', 'shippingCity', 'shippingDistrict', 'shippingAddress'];
const sourceIdentityFieldKeys: OutboundImportFieldKey[] = ['systemOrderNo', 'sourceSubOrderNo'];

function headerRequiresSourceIdentity(columns: string[] | undefined) {
  if (!columns) return false;
  return (columns.includes('订单编号') && columns.includes('原始子订单号'))
    || (columns.includes('系统单号') && columns.includes('平台子单号'));
}

function identityMappingComplete(fields: Partial<Record<OutboundImportFieldKey, string>>) {
  return Boolean(fields.systemOrderNo && fields.sourceSubOrderNo && fields.skuCode);
}

function reconcileRecognizedIdentityFields(
  currentFields: Partial<Record<OutboundImportFieldKey, string>>,
  recommendedFields: Partial<Record<OutboundImportFieldKey, string>>
) {
  const reconciled = { ...currentFields };
  for (const key of sourceIdentityFieldKeys) {
    if (recommendedFields[key]) reconciled[key] = recommendedFields[key];
  }
  const identityHeaders = new Set(sourceIdentityFieldKeys.map((key) => reconciled[key]).filter(Boolean));
  for (const key of Object.keys(reconciled) as OutboundImportFieldKey[]) {
    if (sourceIdentityFieldKeys.includes(key) || !identityHeaders.has(reconciled[key])) continue;
    const replacement = recommendedFields[key];
    const usedElsewhere = Object.entries(reconciled).some(([candidateKey, candidateHeader]) => (
      candidateKey !== key && candidateHeader === replacement
    ));
    if (replacement && !usedElsewhere) reconciled[key] = replacement;
  }
  return reconciled;
}


const skuMappingColumns: Array<Column<SalesUnitWarehouseCodeMappingRecord>> = [
  { key: 'shippingCode', title: '货品编号', width: 180 },
  { key: 'warehouseName', title: '所属仓库', width: 180 },
  { key: 'salesUnitName', title: '匹配到的货品名称' },
  {
    key: 'mappingStatus',
    title: '状态',
    width: 150,
    render: (row) => (
      <StatusBadge
        label={row.mappingStatus ?? (row.salesUnitKind === 'optional' ? '待校正组成产品' : '已匹配')}
        status={row.salesUnitKind === 'optional' ? 'pending' : 'success'}
        size="sm"
      />
    )
  }
];

const shopMappingColumns: Array<Column<ShopMappingRow>> = [
  { key: 'warehouseName', title: '来源仓库', width: 200 },
  { key: 'sourceShopValue', title: '来源店铺字段值', width: 220 },
  { key: 'systemShop', title: '系统店铺', width: 220 },
  { key: 'systemShopCode', title: '系统店铺编码', width: 180 },
  { key: 'platform', title: '平台', width: 140 },
];

const warehouseMappingColumns: Array<Column<WarehouseRecord>> = [
  { key: 'name', title: '仓库名称', width: 220 },
  { key: 'code', title: '仓库编号', width: 160 },
  { key: 'region', title: '区域', width: 140 },
  { key: 'type', title: '仓库类型', width: 140 },
  { key: 'status', title: '状态', width: 100 }
];

function periodText(preview: OutboundImportPreview) {
  if (preview.period.start && preview.period.end) {
    return preview.period.start === preview.period.end ? preview.period.start : `${preview.period.start} 至 ${preview.period.end}`;
  }
  return '未识别';
}

function unresolvedCount(preview: OutboundImportPreview) {
  return preview.unmatchedShops.length + preview.unmatchedSkuCodes.length + preview.validationErrors.length;
}

function validationErrorId(error: Pick<OutboundValidationError, 'rowNo' | 'code'>) {
  return `${error.rowNo}:${error.code}`;
}

function navigateOutboundImport(href: string) {
  window.dispatchEvent(new CustomEvent('rbos:navigate', { detail: { href } }));
}

function outboundConflictHref(importRoot: string, batchId: string) {
  return `${importRoot}/conflicts?batchId=${encodeURIComponent(batchId)}`;
}

function amountReceipt(preview: OutboundImportPreview) {
  if (preview.mapping?.quantityOnly) {
    return { title: preview.status === 'confirmed' ? '数量已导入，金额未导入' : '本次只会导入数量', tone: 'warning' as const, body: '本次未导入金额，销售看板将不包含该批次金额。' };
  }
  if (preview.mapping?.amount.mapped) {
    const amount = preview.mapping.amount;
    return {
      title: preview.status === 'confirmed' ? `金额已导入 ${amount.snapshotRows} 行` : `金额可导入 ${amount.snapshotRows} 行`,
      tone: amount.missingRows > 0 ? 'warning' as const : 'success' as const,
      body: `${amount.sourceColumn ? `来源列“${amount.sourceColumn}”` : '金额来源列已脱敏'}；${amount.missingRows > 0 ? `另有 ${amount.missingRows} 行缺少有效金额。` : '没有缺失金额。'}${preview.status === 'confirmed' ? ' 已进入销售数据看板。' : ''}`
    };
  }
  return { title: '本批次没有金额快照', tone: 'warning' as const, body: '金额不会出现在销售数据看板；请返回字段匹配，选择销售金额来源列后重新检查。' };
}


function keywordIncludes(values: unknown[], keyword: string) {
  const normalized = keyword.trim().toLowerCase();
  if (!normalized) {
    return true;
  }
  return values.some((value) => String(value ?? '').toLowerCase().includes(normalized));
}

function ImportPreviewWindow({
  canRepreview,
  canWrite,
  confirming,
  confirmationUncertain,
  embedded = false,
  open,
  onClose,
  onConfirm,
  onQueryConfirmation,
  onRepreview,
  onViewRelatedBatch,
  preview,
  repreviewing
}: {
  canRepreview: boolean;
  canWrite: boolean;
  confirming: boolean;
  confirmationUncertain: boolean;
  embedded?: boolean;
  open: boolean;
  onClose: () => void;
  onConfirm: (confirmedPendingGoodsCodes: string[], confirmScopeOverwrite: boolean) => void;
  onQueryConfirmation: () => void;
  onRepreview: () => void;
  onViewRelatedBatch: (batchId: string) => void;
  preview: OutboundImportPreview | null;
  repreviewing: boolean;
}) {
  const resultRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (embedded && open && preview?.batchId) {
      resultRef.current?.focus({ preventScroll: true });
      resultRef.current?.scrollIntoView?.({ block: 'start' });
    }
  }, [embedded, open, preview?.batchId]);
  const [confirmedPendingGoodsCodes, setConfirmedPendingGoodsCodes] = useState<string[]>([]);
  const [scopeOverwriteConfirmed, setScopeOverwriteConfirmed] = useState(false);
  const [historicalReviewConfirmed, setHistoricalReviewConfirmed] = useState(false);
  const historicalReview = preview?.recoveryTask?.taskState === 'historical_review';
  const overwriteScopeLabel = preview?.importScope
    ? `${preview.importScope.start} 至 ${preview.importScope.end}`
    : preview?.settlementMonth ?? '所选范围';
  const autoCreatableSkuCount = preview?.autoCreatableSkuCodes?.length ?? 0;
  const blockedSkuCount = preview?.blockedSkuCodes?.length ?? 0;
  const pendingGoodsRequireConfirmation = preview?.status !== 'confirmed' && autoCreatableSkuCount > 0;
  const allPendingGoodsConfirmed = !pendingGoodsRequireConfirmation || Boolean(preview?.autoCreatableSkuCodes.every((code) => confirmedPendingGoodsCodes.includes(code)));
  const nonBlockingProblemCount = preview?.validationErrors.filter((error) => error.nonBlocking).length ?? 0;
  const blockingProblemCount = (preview?.validationErrors.length ?? 0) - nonBlockingProblemCount;
  const validationProblemRows: ValidationProblemRow[] = (preview?.validationErrors ?? []).map((error) => ({ ...error, id: validationErrorId(error) }));
  const amountSummary = preview ? amountReceipt(preview) : null;

  useEffect(() => {
    setConfirmedPendingGoodsCodes([]);
    setScopeOverwriteConfirmed(false);
    setHistoricalReviewConfirmed(false);
  }, [preview?.batchId]);

  function togglePendingGoodsConfirmation(code: string, checked: boolean) {
    setConfirmedPendingGoodsCodes((current) => checked
      ? current.includes(code) ? current : [...current, code]
      : current.filter((item) => item !== code));
  }
  const validationProblemColumns: Array<Column<ValidationProblemRow>> = [
    { key: 'rowNo', title: '问题行', width: 110, render: (row) => `第 ${row.rowNo} 行` },
    { key: 'field', title: '字段', width: 140 },
    { key: 'value', title: '原始值', width: 120, render: (row) => row.value === undefined || row.value === null || row.value === '' ? '空值' : String(row.value) },
    { key: 'message', title: '问题说明' },
    {
      key: 'override',
      title: '处理结果',
      width: 260,
      render: (row) => row.nonBlocking
        ? <StatusBadge label="留空并导入" size="sm" status="warning" />
        : <StatusBadge label="必须修正" size="sm" status="danger" />
    }
  ];
  const previewContent = preview?.recoveryTask?.taskState === 'completed_elsewhere' ? (
    <FeedbackNotice
      action={preview.recoveryTask.relatedBatchId ? { label: '查看完成记录', onClick: () => onViewRelatedBatch(preview.recoveryTask!.relatedBatchId!) } : undefined}
      title="此文件已有完成记录"
      tone="info"
    >{preview.recoveryTask.reason}</FeedbackNotice>
  ) : preview ? (
    <div className={`outbound-page__preview${repreviewing ? ' outbound-page__preview--loading' : ''}`}>
      {repreviewing ? <LoadingState className="outbound-page__preview-loading" label="正在重新检查原始文件" /> : null}
      {historicalReview ? <FeedbackNotice
        action={preview.recoveryTask?.relatedBatchId ? { label: '查看后续导入', onClick: () => onViewRelatedBatch(preview.recoveryTask!.relatedBatchId!) } : undefined}
        title="历史预览需要核实"
        tone="warning"
      >{preview.recoveryTask?.reason}</FeedbackNotice> : null}
      <section className="outbound-page__check-card" aria-label="出库导入检查结果">
        <div className="outbound-page__check-card-heading">
          <h4>本次检查结果</h4>
          {nonBlockingProblemCount > 0 && preview.status === 'previewed' && blockingProblemCount === 0 && blockedSkuCount === 0 && autoCreatableSkuCount === 0 ? null : <StatusBadge
            label={preview.status === 'replaced' ? '已被后续导入替换' : preview.status === 'confirmed' ? '批次已确认' : blockingProblemCount > 0 ? `${blockingProblemCount} 个身份或数据问题需修正` : blockedSkuCount > 0 ? `${blockedSkuCount} 个货品编号需人工处理` : autoCreatableSkuCount > 0 ? `${confirmedPendingGoodsCodes.length}/${autoCreatableSkuCount} 个待创建货品已确认` : !preview.confirmable ? '存在待处理问题' : '全部匹配，可导入'}
            status={preview.status === 'replaced' || preview.status === 'confirmed' ? 'locked' : blockingProblemCount > 0 || blockedSkuCount > 0 ? 'danger' : autoCreatableSkuCount > 0 || !preview.confirmable ? 'warning' : 'success'}
            size="sm"
          />}
        </div>
        <dl className="outbound-page__check-details">
          <div><dt>导入范围</dt><dd>{preview.warehouse.name} · {preview.importScope ? `${preview.importScope.start} 至 ${preview.importScope.end}` : preview.settlementMonth ?? '未选择月份'} · {periodText(preview)}</dd></div>
          <div><dt>写入方式</dt><dd>{preview.writeMode !== 'incremental' ? `覆盖数据：新文件作为 ${overwriteScopeLabel} 的唯一依据` : '增量导入：按出库明细身份更新'}</dd></div>
          <div><dt>写入内容</dt><dd>{preview.rowCount} 行出库数量；{amountSummary?.title ?? '金额状态未保留'}</dd></div>
          {preview.overwriteImpact.totalRows > 0 ? <div className="outbound-page__check-attention"><dt>覆盖提醒</dt><dd>将替换 {preview.overwriteImpact.totalRows} 行、{preview.overwriteImpact.totalQuantity} 件原数据；确认前不会写入。</dd></div> : null}
          {preview.skippedRows.total > 0 ? <div><dt>自动处理</dt><dd>{[
            (preview.skippedRows.byReason.total ?? 0) > 0 ? `已忽略 ${preview.skippedRows.byReason.total} 条合计行` : '',
            preview.skippedRows.byReason.empty > 0 ? `已忽略 ${preview.skippedRows.byReason.empty} 条空白行` : '',
            preview.skippedRows.byReason.na > 0 ? `已忽略 ${preview.skippedRows.byReason.na} 条全 NA 行` : ''
          ].filter(Boolean).join('；')}</dd></div> : null}
          {(preview.mapping?.amount.missingRows ?? 0) > 0 ? <div className="outbound-page__check-attention"><dt>需关注</dt><dd>{preview.mapping?.amount.missingRows} 行缺少金额</dd></div> : null}
          {preview.status === 'replaced' || preview.status === 'confirmed' ? <div className="outbound-page__check-history"><dt>批次状态</dt><dd>{preview.status === 'replaced' ? '已被后续导入替换，仅保留审计摘要。' : '已确认导入，仅展示最终结果。'}</dd></div> : null}
        </dl>
      </section>
      {preview.validationErrors.length > 0 ? (
        <FeedbackNotice tone={blockingProblemCount > 0 ? 'error' : 'warning'} title={blockingProblemCount > 0 ? `${blockingProblemCount} 个问题会阻止导入` : `${nonBlockingProblemCount} 个问题行将保留原值导入`}>
          {blockingProblemCount > 0
            ? '只有唯一身份、货品数量和出库日期等无法形成有效明细的问题需要修正；其他缺失字段保留原值并继续导入。'
            : '这些问题不会阻止导入；原表内容会完整保留，无法识别的系统字段保持为空。'}
        </FeedbackNotice>
      ) : null}
      {preview.validationErrors.length > 0 ? (
        <DataTable
          columns={validationProblemColumns}
          density="compact"
          preferenceKey="outbound-import.validation-problems"
          rowKey="id"
          rows={validationProblemRows}
        />
      ) : null}
      {pendingGoodsRequireConfirmation ? (
        <FeedbackNotice tone="warning" title={`将创建 ${autoCreatableSkuCount} 个待校正货品`}>
          需确认全部编码；未全部确认前不会创建货品，也不写入销售数据。
        </FeedbackNotice>
      ) : null}
      {pendingGoodsRequireConfirmation ? (
        <section aria-label="逐条确认待创建货品" className="outbound-page__pending-goods-confirmations">
          {preview.autoCreatableSkuCodes.map((code, index) => {
            const mapping = preview.unmatchedSkuMappings.find((item) => item.skuCode === code);
            return (
              <Checkbox
                checked={confirmedPendingGoodsCodes.includes(code)}
                description={mapping?.productName || '文件中未提供货品名称'}
                id={`pending-good-confirmation-${index}`}
                key={code}
                label={`确认创建货品编号 ${code}`}
                onChange={(event) => togglePendingGoodsConfirmation(code, event.target.checked)}
              />
            );
          })}
        </section>
      ) : null}
      {preview.writeMode !== 'incremental' && preview.status === 'previewed' ? (
        <FeedbackNotice tone="warning" title={`将覆盖 ${preview.warehouse.name} ${overwriteScopeLabel} 的原记录`}>
          系统不会比较新旧明细；确认后，该仓库所选范围内仅保留本次文件中的有效记录。范围外记录不受影响，新文件自身校验和月结保护仍然有效。
        </FeedbackNotice>
      ) : null}
      {preview.writeMode !== 'incremental' && preview.status === 'previewed' ? (
        <Checkbox
          checked={scopeOverwriteConfirmed}
          description={`原有 ${preview.overwriteImpact.totalRows} 行、${preview.overwriteImpact.totalQuantity} 件将被替换`}
          id="confirm-scope-overwrite"
          label={`我确认以本次文件覆盖 ${overwriteScopeLabel} 的全部记录`}
          onChange={(event) => setScopeOverwriteConfirmed(event.target.checked)}
        />
      ) : null}
      {confirmationUncertain ? <FeedbackNotice tone="warning" title="导入结果尚未核实">确认响应中断，服务器可能仍在处理。请先查询本次结果，避免重复提交。<Button disabled={confirming} onClick={onQueryConfirmation}>查询导入状态</Button></FeedbackNotice> : null}
      {historicalReview && canWrite && preview.confirmable ? <Checkbox
        checked={historicalReviewConfirmed}
        description="提交旧预览可能更新已导入的明细，请先核对差异。"
        label="我已核对后续导入，仍需提交本批次"
        onChange={(event) => setHistoricalReviewConfirmed(event.target.checked)}
      /> : null}
      <ActionGroup align="start">
        {canWrite && preview.status === 'previewed' && !preview.confirmable ? <Button onClick={() => navigateOutboundImport(outboundConflictHref('/sales/volume/import', preview.batchId))}>处理导入问题</Button> : null}
        {canWrite && canRepreview ? <Button leadingIcon={<Icons.RefreshCw aria-hidden size={16} />} loading={repreviewing} loadingLabel="正在重新检查" onClick={onRepreview}>重新检查</Button> : null}
        {canWrite && preview.status !== 'replaced' ? (
          <Button disabled={confirmationUncertain || repreviewing || preview.status === 'confirmed' || preview.status === 'replaced' || !preview.confirmable || !allPendingGoodsConfirmed || (historicalReview && !historicalReviewConfirmed) || (preview.writeMode !== 'incremental' && !scopeOverwriteConfirmed)} leadingIcon={<Icons.CheckCircle2 aria-hidden size={16} />} loading={confirming} loadingLabel="正在确认" onClick={() => onConfirm(confirmedPendingGoodsCodes, scopeOverwriteConfirmed)} variant="primary">{preview.status === 'confirmed' ? '已确认导入' : preview.writeMode !== 'incremental' ? '确认覆盖数据并导入' : autoCreatableSkuCount > 0 ? `确认导入并创建 ${autoCreatableSkuCount} 个待校正货品` : '确认导入'}</Button>
        ) : null}
      </ActionGroup>
    </div>
  ) : null;

  if (embedded) {
    return open && preview ? (
      <section aria-label="出库导入确认" className="outbound-page__panel" ref={resultRef} tabIndex={-1}>
        <SectionHeader action={<Button onClick={onClose}>收起检查结果</Button>} headingLevel={3} meta={`${preview.sourceFilename} / ${preview.batchId}`} title="检查并确认" />
        {previewContent}
      </section>
    ) : null;
  }

  return (
    <DetailDrawer
      onClose={onClose}
      open={open && Boolean(preview)}
      status={preview?.status === 'replaced' || preview?.status === 'confirmed' ? '历史只读' : '待确认'}
      subtitle={preview ? `${preview.sourceFilename} / ${preview.batchId}` : undefined}
      title="出库导入确认"
      width="xl"
    >
      {previewContent}
    </DetailDrawer>
  );
}

function MatchedMappingsDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [activeTab, setActiveTab] = useState<MappingTabKey>('sku');
  const [keyword, setKeyword] = useState('');
  const [skuMappings, setSkuMappings] = useState<SalesUnitWarehouseCodeMappingRecord[]>([]);
  const [shopMappings, setShopMappings] = useState<WarehouseShopMappingRecord[]>([]);
  const [warehouses, setWarehouses] = useState<WarehouseRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadVersion, setLoadVersion] = useState(0);

  useEffect(() => {
    if (!open) {
      return undefined;
    }
    let isMounted = true;
    setLoading(true);
    setError(null);
    void Promise.all([listSalesUnitWarehouseCodeMappings(), listWarehouseShopMappings(), listWarehouses({ includeArchived: true })])
      .then(([mappingResponse, shopMappingResponse, warehouseResponse]) => {
        if (!isMounted) {
          return;
        }
        setSkuMappings(mappingResponse.data);
        setShopMappings(shopMappingResponse.data);
        setWarehouses(warehouseResponse.data);
      })
      .catch((loadError) => {
        if (!isMounted) {
          return;
        }
        const message = getApiErrorMessage(loadError, '已匹配映射加载失败，请检查权限或稍后重试。');
        setError(message);
        notifyApiError(loadError, '已匹配映射加载失败，请检查权限或稍后重试。', { dedupeKey: 'outbound-import-mappings-load' });
      })
      .finally(() => {
        if (isMounted) {
          setLoading(false);
        }
      });
    return () => {
      isMounted = false;
    };
  }, [loadVersion, open]);

  const shopRows = useMemo<ShopMappingRow[]>(() => {
    return shopMappings.map((mapping) => ({
      id: mapping.id,
      sourceShopValue: mapping.matchingCode,
      warehouseName: mapping.warehouseName,
      systemShop: mapping.shop,
      systemShopCode: mapping.shopCode,
      platform: mapping.platform,
      status: mapping.status
    }));
  }, [shopMappings]);

  const filteredSkuMappings = useMemo(
    () => skuMappings.filter((row) => keywordIncludes([row.shippingCode, row.warehouseName, row.salesUnitName, row.salesUnitId], keyword)),
    [keyword, skuMappings]
  );
  const filteredShopRows = useMemo(
    () => shopRows.filter((row) => keywordIncludes([row.sourceShopValue, row.warehouseName, row.systemShop, row.systemShopCode, row.platform, row.status], keyword)),
    [keyword, shopRows]
  );
  const filteredWarehouses = useMemo(
    () => warehouses.filter((row) => keywordIncludes([row.name, row.code, row.region, row.type, row.status], keyword)),
    [keyword, warehouses]
  );

  return (
    <DetailDrawer
      onClose={onClose}
      open={open}
      subtitle="出库导入识别依据"
      title="已匹配映射"
      width="xl"
    >
      {loading ? <LoadingState label="正在加载已匹配映射" skeleton={{ rows: 6, variant: 'table' }} /> : error ? (
        <ErrorState description={error} errorCode="OUTBOUND_MAPPING_LOAD_FAILED" onRetry={() => setLoadVersion((value) => value + 1)} title="已匹配映射加载失败" />
      ) : <div className="outbound-page__mapping-drawer">
        <div className="outbound-page__mapping-toolbar">
          <SegmentedControl ariaLabel="映射分区" onValueChange={(value) => setActiveTab(value as MappingTabKey)} options={mappingTabOptions} value={activeTab} />
          <FormField className="outbound-page__mapping-search" label="关键字过滤">
            <Input aria-label="关键字过滤" onChange={(event) => setKeyword(event.target.value)} placeholder="输入编号、店铺、仓库或平台" value={keyword} />
          </FormField>
        </div>

        {activeTab === 'sku' ? (
          <section className="outbound-page__mapping-section" aria-label="货品编号匹配">
            <DataTable
              columns={skuMappingColumns}
              density="compact"
              emptyState={{ title: '暂无货品编号映射', description: keyword ? '没有符合当前关键字的映射。' : '系统还没有已确认的货品编号映射。' }}
              preferenceKey="outbound-import.mappings.sku"
              rowKey="shippingCode"
              rows={filteredSkuMappings}
            />
          </section>
        ) : null}

        {activeTab === 'shop' ? (
          <section className="outbound-page__mapping-section" aria-label="店铺匹配">
            <div className="outbound-page__mapping-note">
              这里展示库存来源文件中出现过并已确认的店铺字段值。未匹配值会在检查文件后进入冲突处理，由你选择对应的系统店铺。
            </div>
            <DataTable
              columns={shopMappingColumns}
              density="compact"
              emptyState={{ title: '暂无来源店铺匹配', description: keyword ? '没有符合当前关键字的店铺匹配。' : '检查文件后，未识别的来源店铺将进入冲突处理。' }}
              preferenceKey="outbound-import.mappings.shops"
              rowKey="id"
              rows={filteredShopRows}
            />
          </section>
        ) : null}

        {activeTab === 'warehouse' ? (
          <section className="outbound-page__mapping-section" aria-label="仓库匹配">
            <div className="outbound-page__mapping-note">
              页面选择的仓库优先；未选择时，系统会按文件名识别模板和仓库。当前可识别“润佳/山药米饮”和“郴州/豆奶/景发”，最终名称以仓库资料为准。
            </div>
            <DataTable
              columns={warehouseMappingColumns}
              density="compact"
              emptyState={{ title: '暂无仓库字典', description: keyword ? '没有符合当前关键字的仓库。' : '系统还没有可用于识别的仓库主数据。' }}
              preferenceKey="outbound-import.mappings.warehouses"
              rowKey="id"
              rows={filteredWarehouses}
            />
          </section>
        ) : null}
      </div>}
    </DetailDrawer>
  );
}

export type OutboundImportState = {
  batchId: string | null;
  sourceFilename: string;
  sourceFileId?: string | null;
  warehouseId?: string | null;
  pending: boolean;
  busy: boolean;
};

export type OutboundImportWorkspaceProps = {
  route?: RouteDefinition;
  restoreBatchId?: string;
  restoreSourceFileId?: string;
  restoreSourceFilename?: string;
  restoreWarehouseId?: string;
  embedded?: boolean;
  onConfirmed?: (preview: OutboundImportPreview) => void;
  onStateChange?: (state: OutboundImportState) => void;
  onOpenRelatedBatch?: (batchId: string) => void;
};

export function OutboundImportWorkspace({ route, restoreBatchId = '', restoreSourceFileId = '', restoreSourceFilename = '', restoreWarehouseId = '', embedded = false, onConfirmed, onStateChange, onOpenRelatedBatch }: OutboundImportWorkspaceProps) {
  const viewPermission = route?.permission ?? 'outbound.view';
  const importRoot = '/sales/volume/import';
  const canImport = hasAnyPermission(['outbound.import', 'inventory.manage', 'salesData.import']);
  const canView = canImport || hasAnyPermission(['outbound.view', 'inventory.view', 'salesData.view']);
  const canManageTemplate = hasAnyPermission(['inventory.manage']);
  const requestRevision = useRef(0);
  const scopeSection = useRef<HTMLElement>(null);
  const mappingSection = useRef<HTMLElement>(null);
  const templateRequestRevision = useRef(0);
  const inspectWorkbookRef = useRef<((filename: string, warehouseId: string, templateId: string, template: WarehouseImportTemplateBinding['template'] | undefined, sourceFileId: string) => Promise<void>) | null>(null);
  const previewOperationRef = useRef<{ revision: number; operation: ReturnType<typeof beginAppOperation> } | null>(null);
  const restoringSourceFile = Boolean(restoreSourceFileId);
  const [settlementMonth, setSettlementMonth] = useState(() => (restoreBatchId || restoringSourceFile) ? '' : businessDateInShanghai().slice(0, 7));
  const initialMonth = (restoreBatchId || restoringSourceFile) ? '' : businessDateInShanghai().slice(0, 7);
  const [scopeMode, setScopeMode] = useState<ImportScopeMode>('month_range');
  const [monthFrom, setMonthFrom] = useState(initialMonth);
  const [monthTo, setMonthTo] = useState(initialMonth);
  const [exactRange, setExactRange] = useState({ from: initialMonth ? `${initialMonth}-01` : '', to: initialMonth ? monthEnd(initialMonth) : '' });
  const [warehouseId, setWarehouseId] = useState(restoreWarehouseId);
  const [warehouses, setWarehouses] = useState<WarehouseRecord[]>([]);
  const [warehouseLoading, setWarehouseLoading] = useState(false);
  const [warehouseError, setWarehouseError] = useState<string | null>(null);
  const [sourceFilename, setSourceFilename] = useState(restoreSourceFilename);
  const [sourceFile, setSourceFile] = useState<File | null>(null);
  const [sourceFileId, setSourceFileId] = useState(restoreSourceFileId);
  const [sourceFileWarehouseId, setSourceFileWarehouseId] = useState<string | null>(restoreWarehouseId || null);
  const [sourceArchiveError, setSourceArchiveError] = useState<string | null>(null);
  const [sourceFileRetired, setSourceFileRetired] = useState(false);
  const [sourceWarehouseChangeBlocked, setSourceWarehouseChangeBlocked] = useState(false);
  const [archivingSource, setArchivingSource] = useState(false);
  const sourceArchiveRevision = useRef(0);
  const [inspection, setInspection] = useState<OutboundWorkbookInspection | null>(null);
  const [sheetName, setSheetName] = useState('');
  const [headerRow, setHeaderRow] = useState<number | undefined>();
  const [fields, setFields] = useState<Partial<Record<OutboundImportFieldKey, string>>>({});
  const [preview, setPreview] = useState<OutboundImportPreview | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [mappingDrawerOpen, setMappingDrawerOpen] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [uncertainConfirmationBatchId, setUncertainConfirmationBatchId] = useState<string | null>(null);
  const confirmationUncertain = Boolean(preview && uncertainConfirmationBatchId === preview.batchId);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const lastAutoPreviewInputRef = useRef<PreviewInput | null>(null);
  const skipNextAutoPreviewRef = useRef(false);
  const [templateBinding, setTemplateBinding] = useState<WarehouseImportTemplateBinding | null>(null);
  const [selectedTemplateId, setSelectedTemplateId] = useState('');
  const [templateUnlocked, setTemplateUnlocked] = useState(false);
  const [unlockConfirmOpen, setUnlockConfirmOpen] = useState(false);
  const [templateLoading, setTemplateLoading] = useState(false);
  const [templateSaving, setTemplateSaving] = useState(false);
  const [writeMode, setWriteMode] = useState<ImportWriteMode>('incremental');
  const [overwriteConfirmOpen, setOverwriteConfirmOpen] = useState(false);
  const [pendingNavigation, setPendingNavigation] = useState<PendingNavigation | null>(null);
  const [unavailableRestoreBatchId, setUnavailableRestoreBatchId] = useState<string | null>(null);
  const recoverableBatchId = restoreBatchId !== unavailableRestoreBatchId ? restoreBatchId : '';
  const completedElsewhere = preview?.recoveryTask?.taskState === 'completed_elsewhere';
  const importComplete = preview?.status === 'confirmed' || preview?.status === 'replaced' || completedElsewhere;
  const restoredConfirmableWithoutSource = Boolean(
    restoreBatchId
    && preview?.batchId === restoreBatchId
    && preview.status === 'previewed'
    && preview.confirmable
    && !sourceFile
    && !sourceFileId
  );
  const pendingImport = canImport && !importComplete && Boolean(preview || sourceFile || sourceFileId || recoverableBatchId);
  const importBusy = loading || confirming || templateLoading || templateSaving || archivingSource;
  const currentBatchId = preview?.batchId ?? (sourceFile || sourceFileId ? null : recoverableBatchId || null);
  useUnsavedChangesWarning(!embedded && pendingImport, '本次出库导入尚未完成，请确认结果后再离开。');
  useNavigationGuard(!embedded && pendingImport, (navigation) => setPendingNavigation(navigation));
  useEffect(() => {
    onStateChange?.({ batchId: currentBatchId, sourceFilename, sourceFileId: sourceFileId || null, warehouseId: warehouseId || null, pending: pendingImport, busy: importBusy });
    if (!embedded && pendingImport && currentBatchId) {
      const url = new URL(window.location.href);
      url.searchParams.set('batchId', currentBatchId);
      window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
    } else if (!embedded && unavailableRestoreBatchId) {
      const url = new URL(window.location.href);
      for (const key of ['batchId', 'pendingImportBatchId']) {
        if (url.searchParams.get(key) === unavailableRestoreBatchId) url.searchParams.delete(key);
      }
      window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
    }
  }, [currentBatchId, embedded, importBusy, onStateChange, pendingImport, sourceFileId, sourceFilename, unavailableRestoreBatchId, warehouseId]);
  const warehouseOptions = useMemo(
    () =>
      warehouses
        .filter((warehouse) => warehouse.status !== '已归档' && warehouse.status !== 'archived')
        .map((warehouse) => ({ label: warehouse.name, value: warehouse.id })),
    [warehouses]
  );
  const selectedSheet = inspection?.sheets.find((sheet) => sheet.name === sheetName);
  const selectedHeader = selectedSheet?.headerCandidates.find((candidate) => candidate.rowNo === headerRow);
  const sourceIdentityRequired = headerRequiresSourceIdentity(selectedHeader?.columns);
  const requiredImportFields = importFieldDefinitions.filter((field) => field.required || (sourceIdentityRequired && sourceIdentityFieldKeys.includes(field.key)));
  const requiredMappingComplete = requiredImportFields.every((field) => Boolean(fields[field.key]))
    && identityMappingComplete(fields);
  const hasCombinedRegionMapping = Boolean(fields.shippingAddress);
  const hasAnyStructuredRegionMapping = Boolean(fields.shippingProvince || fields.shippingCity || fields.shippingDistrict);
  const regionMappingComplete = !(hasCombinedRegionMapping && hasAnyStructuredRegionMapping);
  const hasDuplicateMapping = Object.values(fields).filter(Boolean).some((value, index, values) => values.indexOf(value) !== index);
  const recognitionComplete = Boolean(inspection && selectedHeader && requiredMappingComplete && regionMappingComplete && !hasDuplicateMapping);
  const templateDraftChanged = Boolean(templateBinding && (
    sheetName !== templateBinding.template.sheetName
    || headerRow !== templateBinding.template.headerRow
    || importFieldDefinitions.some((field) => (fields[field.key] ?? '') !== (templateBinding.template.fields[field.key] ?? ''))
  ));
  const dateFrom = scopeMode === 'month_range' ? (monthFrom ? `${monthFrom}-01` : '') : exactRange.from;
  const dateTo = scopeMode === 'month_range' ? monthEnd(monthTo) : exactRange.to;
  useProvideAiInsightsContext({
    surface: 'sales',
    filters: {
      dateFrom,
      dateTo,
      warehouseId
    },
    pageTitle: route?.title ?? '销售数据导入',
    pagePath: route?.path ?? '/sales/volume/import',
    contextLabel: '已采用销售数据导入页当前日期范围与仓库'
  });
  const importRangeComplete = Boolean(dateFrom && dateTo && dateFrom <= dateTo);
  const canReplaceMonth = scopeMode === 'month_range' && Boolean(monthFrom) && monthFrom === monthTo;
  const canReplaceScope = canReplaceMonth || (scopeMode === 'exact_date' && importRangeComplete);
  const previewInput = useMemo<PreviewInput | null>(() => {
    if (!canImport || !sourceFileId || !importRangeComplete || !warehouseId || !recognitionComplete || templateUnlocked || !selectedTemplateId) return null;
    return {
      sourceFilename, sourceFileId, warehouseId, settlementMonth, dateFrom, dateTo, scopeMode, writeMode,
      workbookFingerprint: inspection?.fingerprint,
      detectedAmountColumns: selectedHeader?.detectedAmountColumns,
      templateId: selectedTemplateId,
      templateBindingVersion: selectedTemplateId === templateBinding?.templateId ? templateBinding.bindingVersion : undefined
    };
  }, [canImport, sourceFileId, importRangeComplete, warehouseId, recognitionComplete, templateUnlocked, selectedTemplateId,
    sourceFilename, settlementMonth, dateFrom, dateTo, scopeMode, writeMode, inspection, selectedHeader, templateBinding]);

  useEffect(() => () => {
    requestRevision.current += 1;
    templateRequestRevision.current += 1;
    previewOperationRef.current?.operation.dismiss();
    previewOperationRef.current = null;
  }, []);

  function invalidatePreview() {
    setPreviewError(null);
    requestRevision.current += 1;
    previewOperationRef.current?.operation.dismiss();
    previewOperationRef.current = null;
    setLoading(false);
    if (preview) {
      setPreview(null);
      setPreviewOpen(false);
      setMessage('导入范围、文件或字段映射已变更，系统将自动重新检查。');
    } else if (loading) {
      setMessage(null);
    }
  }

  function changeScopeMode(value: string) {
    setScopeMode(value as ImportScopeMode);
    setWriteMode('incremental');
    setSettlementMonth('');
    invalidatePreview();
  }

  function changeWriteMode(value: string) {
    if (value === 'incremental') {
      setWriteMode('incremental');
      setSettlementMonth('');
      invalidatePreview();
      return;
    }
    if (!canReplaceScope) return;
    setOverwriteConfirmOpen(true);
  }

  async function changeWarehouse(value: string) {
    if (sourceFileId && sourceFileWarehouseId && sourceFileWarehouseId !== value && !sourceFile) {
      setSourceWarehouseChangeBlocked(true);
      setMessage('当前原始文件已归档到原仓库；请重新选择文件后再切换仓库。');
      return;
    }
    const templateRevision = templateRequestRevision.current + 1;
    templateRequestRevision.current = templateRevision;
    setWarehouseId(value);
    setWriteMode('incremental');
    setTemplateBinding(null);
    setSelectedTemplateId('');
    setTemplateUnlocked(false);
    setUnlockConfirmOpen(false);
    setInspection(null);
    setSheetName('');
    setHeaderRow(undefined);
    setFields({});
    invalidatePreview();
    setTemplateLoading(true);
    try {
      const bindingResponse = await getWarehouseImportTemplateBinding(value, 'outbound');
      if (templateRevision !== templateRequestRevision.current) {
        return;
      }
      setTemplateBinding(bindingResponse.data);
      setSelectedTemplateId(bindingResponse.data?.templateId ?? '');
      if (!bindingResponse.data) {
        setMessage('该仓库尚未设置当前出库模板，请先到库存中心的仓库设置中完成模板设置。');
        return;
      }
      if (sourceFileId && sourceFilename && sourceFileWarehouseId && sourceFileWarehouseId !== value && sourceFile) {
        const archiveRevision = sourceArchiveRevision.current + 1;
        sourceArchiveRevision.current = archiveRevision;
        setArchivingSource(true);
        setSourceArchiveError(null);
        setMessage('正在按新仓库保存原始文件。');
        try {
          const archived = await archiveOutboundImportSourceFile({ sourceFilename: sourceFile.name, warehouseId: value, file: sourceFile });
          if (templateRevision !== templateRequestRevision.current || archiveRevision !== sourceArchiveRevision.current) return;
          setSourceFileId(archived.data.sourceFileId);
          setSourceFileWarehouseId(archived.data.warehouseId ?? value);
          setSourceWarehouseChangeBlocked(false);
          await inspectWorkbook(sourceFile.name, value, bindingResponse.data.templateId, bindingResponse.data.template, archived.data.sourceFileId);
        } catch (error) {
          if (templateRevision === templateRequestRevision.current && archiveRevision === sourceArchiveRevision.current) {
            const errorMessage = getApiErrorMessage(error, '按新仓库保存原始文件失败，请重新选择文件后再试。');
            setSourceArchiveError(errorMessage);
            setMessage(errorMessage);
            notifyApiError(error, errorMessage, { dedupeKey: 'outbound-import-source-rearchive' });
          }
        } finally {
          if (archiveRevision === sourceArchiveRevision.current) setArchivingSource(false);
        }
        return;
      }
      if (sourceFileId && sourceFilename) {
        await inspectWorkbook(sourceFilename, value, bindingResponse.data.templateId, bindingResponse.data.template, sourceFileId);
      }
    }
    catch (error) {
      if (templateRevision === templateRequestRevision.current) {
        setMessage(getApiErrorMessage(error, '仓库当前模板加载失败，请稍后重试。'));
      }
    }
    finally {
      if (templateRevision === templateRequestRevision.current) {
        setTemplateLoading(false);
      }
    }
  }

  useEffect(() => {
    if (!canImport) {
      return undefined;
    }
    let isMounted = true;
    setWarehouseLoading(true);
    setWarehouseError(null);
    void listWarehouses()
      .then((response) => {
        if (!isMounted) {
          return;
        }
        setWarehouses(response.data);
        const defaultWarehouse = restoreWarehouseId
          ? response.data.find((warehouse) => warehouse.id === restoreWarehouseId && warehouse.status !== '已归档' && warehouse.status !== 'archived')
          : (restoreBatchId || restoringSourceFile)
            ? undefined
            : response.data.find((warehouse) => warehouse.status !== '已归档' && warehouse.status !== 'archived');
        if (!defaultWarehouse) {
          return;
        }
        const templateRevision = templateRequestRevision.current + 1;
        templateRequestRevision.current = templateRevision;
        setWarehouseId(defaultWarehouse.id);
        setTemplateLoading(true);
        void getWarehouseImportTemplateBinding(defaultWarehouse.id, 'outbound')
          .then((bindingResponse) => {
            if (!isMounted || templateRevision !== templateRequestRevision.current) {
              return;
            }
            setTemplateBinding(bindingResponse.data);
            setSelectedTemplateId(bindingResponse.data?.templateId ?? '');
            if (!bindingResponse.data) {
              setMessage('该仓库尚未设置当前出库模板，请先到库存中心的仓库设置中完成模板设置。');
            } else if (restoreSourceFileId && restoreSourceFilename) {
              void inspectWorkbookRef.current?.(restoreSourceFilename, defaultWarehouse.id, bindingResponse.data.templateId, bindingResponse.data.template, restoreSourceFileId);
            }
          })
          .catch((error) => {
            if (isMounted && templateRevision === templateRequestRevision.current) {
              setMessage(getApiErrorMessage(error, '仓库当前模板加载失败，请稍后重试。'));
            }
          })
          .finally(() => {
            if (isMounted && templateRevision === templateRequestRevision.current) {
              setTemplateLoading(false);
            }
          });
      })
      .catch(() => {
        if (!isMounted) {
          return;
        }
        setWarehouseError('仓库列表加载失败，请检查库存查看权限或稍后重试。');
      })
      .finally(() => {
        if (isMounted) {
          setWarehouseLoading(false);
        }
      });
    return () => {
      isMounted = false;
    };
  }, [canImport, restoreBatchId, restoreSourceFileId, restoreSourceFilename, restoreWarehouseId, restoringSourceFile]);

  useEffect(() => {
    if (!canView || !restoreBatchId) {
      return undefined;
    }
    let mounted = true;
    setLoading(true);
    setMessage('正在恢复出库导入...');
    void getOutboundImportBatch(restoreBatchId)
      .then(async (response) => {
        if (!mounted) {
          return;
        }
        const restored = await waitForOutboundBatch(response.data, (batch) => {
          if (!mounted) return;
          setPreview(batch);
          if (outboundBatchIsRunning(batch)) {
            setMessage(batch.status === 'reconciling' ? '数据已写入，正在恢复销售核对更新…' : '正在恢复后台导入…');
          }
        }, () => !mounted);
        if (!mounted || !restored) return;
        setPreview(restored);
        setWriteMode(restored.writeMode);
        setSettlementMonth(restored.settlementMonth ?? '');
        if (restored.importScope) {
          setScopeMode(restored.importScope.mode);
          setExactRange({ from: restored.importScope.start, to: restored.importScope.end });
          setMonthFrom(restored.importScope.start.slice(0, 7));
          setMonthTo(restored.importScope.end.slice(0, 7));
        }
        setWarehouseId(restored.warehouse.id);
        setSourceFilename(restored.sourceFilename);
        if (restored.recoveryTask?.taskState === 'completed_elsewhere') {
          setPreviewOpen(true);
          setMessage(null);
          return;
        }
        if (!canImport) {
          setPreviewOpen(true);
          setMessage('已恢复历史导入；当前角色不能重新检查或确认导入。');
          return;
        }
        if (restored.status === 'confirmed' || restored.status === 'replaced') {
          setPreviewOpen(true);
          setMessage(restored.status === 'replaced' ? '已恢复被后续覆盖数据替换的批次；当前仅保留审计摘要。' : '已恢复已确认批次，仅供查看。');
          return;
        }
        if (restored.status !== 'previewed') {
          setPreviewOpen(false);
          navigateOutboundImport(outboundConflictHref(importRoot, restored.batchId));
          return;
        }
        if (!restored.confirmable) {
          setPreviewOpen(false);
          navigateOutboundImport(outboundConflictHref(importRoot, restored.batchId));
          return;
        }
        setPreviewOpen(true);
        setMessage(restored.sourceFileRequired || !restored.recheckable
          ? '此导入未保存原始文件，可继续处理已恢复的检查结果。'
          : '已恢复可确认结果，请核对后确认导入。');
      })
      .catch((error) => {
        if (mounted) {
          if (error instanceof ApiError && [403, 404, 410].includes(error.status)) {
            setUnavailableRestoreBatchId(restoreBatchId);
            setPreview(null);
            setPreviewOpen(false);
          }
          const errorMessage = getApiErrorMessage(error, '导入恢复失败，请稍后重试。');
          setMessage(errorMessage);
          notifyApiError(error, errorMessage, { dedupeKey: 'outbound-import-restore' });
        }
      })
      .finally(() => {
        if (mounted) {
          setLoading(false);
        }
      });
    return () => {
      mounted = false;
    };
  }, [canImport, canView, importRoot, restoreBatchId]);

  async function readWorkbook(file: File) {
    if (file === sourceFile && sourceFileId) {
      setSourceArchiveError(null);
      setMessage(warehouseId ? '正在重新按当前模板读取已归档的原始文件。' : '原始文件已归档；选择导入仓库后即可重新读取。');
      if (warehouseId) await inspectWorkbook(file.name, warehouseId, selectedTemplateId, templateBinding?.template, sourceFileId);
      return;
    }
    const archiveRevision = sourceArchiveRevision.current + 1;
    sourceArchiveRevision.current = archiveRevision;
    requestRevision.current += 1;
    previewOperationRef.current?.operation.dismiss();
    previewOperationRef.current = null;
    setLoading(false);
    setPreview(null);
    setPreviewOpen(false);
    setInspection(null);
    setTemplateUnlocked(false);
    setUnlockConfirmOpen(false);
    setSheetName('');
    setHeaderRow(undefined);
    setFields({});
    setPreviewError(null);
    setSourceFilename(file.name);
    setSourceFile(file);
    setSourceFileId('');
    setSourceFileWarehouseId(null);
    setSourceWarehouseChangeBlocked(false);
    setSourceArchiveError(null);
    setSourceFileRetired(false);
    setArchivingSource(true);
    setMessage('正在保存原始文件；保存后才会读取和检查工作簿。');
    let archivedSourceFileId = '';
    try {
      const archived = await archiveOutboundImportSourceFile({ sourceFilename: file.name, warehouseId: warehouseId || undefined, file });
      if (archiveRevision !== sourceArchiveRevision.current) return;
      archivedSourceFileId = archived.data.sourceFileId;
      setSourceFileId(archivedSourceFileId);
      setSourceFileWarehouseId(archived.data.warehouseId ?? null);
      setSourceWarehouseChangeBlocked(false);
      setSourceArchiveError(null);
      setSourceFileRetired(false);
      setMessage(warehouseId ? '原始文件已保存，正在按当前模板读取工作簿。' : `原始文件已保存；选择导入仓库后即可读取 ${file.name}。`);
    } catch (error) {
      if (archiveRevision !== sourceArchiveRevision.current) return;
      const errorMessage = getApiErrorMessage(error, '原始文件保存失败，尚未归档；请重试。');
      setSourceArchiveError(errorMessage);
      setMessage('原始文件尚未归档，系统不会开始检查或写入出库数据。');
      notifyApiError(error, errorMessage, { dedupeKey: 'outbound-import-source-archive' });
      return;
    } finally {
      if (archiveRevision === sourceArchiveRevision.current) setArchivingSource(false);
    }
    if (warehouseId) {
      let targetTemplateId = selectedTemplateId;
      if (!targetTemplateId) {
        setTemplateLoading(true);
        try {
          const bindingResponse = await getWarehouseImportTemplateBinding(warehouseId, 'outbound');
          setTemplateBinding(bindingResponse.data);
          targetTemplateId = bindingResponse.data?.templateId ?? '';
          setSelectedTemplateId(targetTemplateId);
          await inspectWorkbook(file.name, warehouseId, targetTemplateId, bindingResponse.data?.template, archivedSourceFileId);
          return;
        }
        catch (error) {
          setMessage(getApiErrorMessage(error, '仓库当前模板加载失败，请稍后重试。'));
          return;
        }
        finally {
          setTemplateLoading(false);
        }
      }
      await inspectWorkbook(file.name, warehouseId, targetTemplateId, templateBinding?.template, archivedSourceFileId);
    }
  }

  async function retrySourceArchive() {
    if (!sourceFile || sourceFileId || archivingSource) return;
    const archiveRevision = sourceArchiveRevision.current + 1;
    sourceArchiveRevision.current = archiveRevision;
    setArchivingSource(true);
    setSourceArchiveError(null);
    setSourceFileRetired(false);
    setMessage('正在重试保存原始文件。');
    try {
      const archived = await archiveOutboundImportSourceFile({ sourceFilename: sourceFile.name, warehouseId: warehouseId || undefined, file: sourceFile });
      if (archiveRevision !== sourceArchiveRevision.current) return;
      setSourceFileId(archived.data.sourceFileId);
      setSourceFileWarehouseId(archived.data.warehouseId ?? null);
      setSourceWarehouseChangeBlocked(false);
      setMessage(warehouseId ? '原始文件已保存，正在按当前模板读取工作簿。' : '原始文件已保存；请选择导入仓库后继续。');
      if (warehouseId) await inspectWorkbook(sourceFile.name, warehouseId, selectedTemplateId, templateBinding?.template, archived.data.sourceFileId);
    } catch (error) {
      if (archiveRevision !== sourceArchiveRevision.current) return;
      const errorMessage = getApiErrorMessage(error, '原始文件保存失败，尚未归档；请重试。');
      setSourceArchiveError(errorMessage);
      setMessage('原始文件尚未归档，系统不会开始检查或写入出库数据。');
      notifyApiError(error, errorMessage, { dedupeKey: 'outbound-import-source-archive' });
    } finally {
      if (archiveRevision === sourceArchiveRevision.current) setArchivingSource(false);
    }
  }

  const inspectWorkbook = useCallback(async (filename: string, targetWarehouseId: string, targetTemplateId: string, targetTemplate: WarehouseImportTemplateBinding['template'] | undefined, targetSourceFileId: string) => {
    if (!filename || !targetSourceFileId) {
      setMessage('请先选择并保存仓库出库 xlsx 文件。');
      return;
    }
    if (!targetWarehouseId) {
      setMessage('选择导入仓库后，系统会按当前模板读取工作簿。');
      return;
    }
    if (!targetTemplateId) {
      setMessage('该仓库尚未设置当前出库模板，请先到仓库设置中完成模板设置。');
      return;
    }
    if (!targetTemplate || targetTemplate.id !== targetTemplateId) {
      setMessage('当前出库模板信息不完整，请重新选择仓库后再读取工作簿。');
      return;
    }
    setLoading(true);
    const revision = requestRevision.current + 1;
    requestRevision.current = revision;
    setMessage('正在读取工作簿结构；不会写入任何出库记录。');
    try {
      const response = await inspectOutboundImportFile({ sourceFilename: filename, warehouseId: targetWarehouseId, templateId: targetTemplateId, sourceFileId: targetSourceFileId });
      if (revision !== requestRevision.current) return;
      const nextInspection = response.data;
      setSourceFileId(nextInspection.sourceFileId ?? targetSourceFileId);
      setSourceFileWarehouseId(targetWarehouseId);
      const activeTemplate = targetTemplate;
      const firstSheet = nextInspection.sheets.find((sheet) => sheet.name === activeTemplate.sheetName);
      const firstHeader = firstSheet?.headerCandidates.find((candidate) => candidate.rowNo === activeTemplate.headerRow);
      setInspection(nextInspection);
      setSheetName(firstSheet?.name ?? '');
      setHeaderRow(firstHeader?.rowNo);
      const recognizedIdentityFields: Partial<Record<OutboundImportFieldKey, string>> = firstHeader
        && headerRequiresSourceIdentity(firstHeader.columns)
        && firstHeader.recommendedFields.systemOrderNo
        && firstHeader.recommendedFields.sourceSubOrderNo
        ? {
            systemOrderNo: firstHeader.recommendedFields.systemOrderNo,
            sourceSubOrderNo: firstHeader.recommendedFields.sourceSubOrderNo
          }
        : {};
      const nextFields = reconcileRecognizedIdentityFields(activeTemplate.fields, {
        ...firstHeader?.recommendedFields,
        ...recognizedIdentityFields
      });
      setFields(nextFields);
      const nextSourceIdentityRequired = headerRequiresSourceIdentity(firstHeader?.columns);
      const nextRequiredComplete = importFieldDefinitions
        .filter((field) => field.required || (nextSourceIdentityRequired && sourceIdentityFieldKeys.includes(field.key)))
        .every((field) => Boolean(nextFields[field.key]))
        && identityMappingComplete(nextFields);
      const nextHasCombinedRegion = Boolean(nextFields.shippingAddress);
      const nextHasAnyStructuredRegion = Boolean(nextFields.shippingProvince || nextFields.shippingCity || nextFields.shippingDistrict);
      const nextRegionComplete = !(nextHasCombinedRegion && nextHasAnyStructuredRegion);
      const nextValues = Object.values(nextFields).filter(Boolean);
      const nextDuplicate = nextValues.some((value, index) => nextValues.indexOf(value) !== index);
      const needsAdjustment = !firstHeader || !nextRequiredComplete || !nextRegionComplete || nextDuplicate;
      if (!firstHeader) {
        setMessage(null);
      } else if (needsAdjustment) {
        setMessage('工作簿已读取，但当前模板匹配不完整，请解锁并更新模板。');
      } else {
        setMessage(null);
        notification.success('已读取工作簿，系统将自动检查数据。', {
          dedupeKey: `outbound-import-workbook-recognized:${filename}`
        });
      }
    } catch (error) {
      if (revision !== requestRevision.current) return;
      const replacementId = replacementSourceFileId(error);
      if (replacementId) {
        setSourceFileId(replacementId);
        setSourceFileWarehouseId(targetWarehouseId);
      }
      if (sourceFileContentRetired(error)) {
        setSourceFileId('');
        setInspection(null);
        setPreviewError(null);
        setSourceFileRetired(true);
        setMessage('该原始文件已被新上传替换，可查看已确认月度数据或重新选择文件。');
        return;
      }
      const errorMessage = getApiErrorMessage(error, '工作簿读取失败，请确认文件为有效 xlsx。');
      setMessage(errorMessage);
      notifyApiError(error, errorMessage, { dedupeKey: 'outbound-import-inspect' });
    } finally {
      if (revision === requestRevision.current) setLoading(false);
    }
  }, []);
  inspectWorkbookRef.current = inspectWorkbook;

  function selectSheet(nextSheetName: string) {
    if (!templateUnlocked) return;
    const nextSheet = inspection?.sheets.find((sheet) => sheet.name === nextSheetName);
    const candidate = nextSheet?.headerCandidates[0];
    setSheetName(nextSheetName);
    setHeaderRow(candidate?.rowNo);
    setFields(candidate?.recommendedFields ?? {});
    invalidatePreview();
  }

  function selectHeaderRow(value: string) {
    if (!templateUnlocked) return;
    const nextHeader = selectedSheet?.headerCandidates.find((candidate) => candidate.rowNo === Number(value));
    setHeaderRow(nextHeader?.rowNo);
    setFields(nextHeader?.recommendedFields ?? {});
    invalidatePreview();
  }

  function changeField(key: OutboundImportFieldKey, value: string) {
    if (!templateUnlocked) return;
    setFields((current) => {
      if (key === 'shippingAddress' && value) {
        return { ...current, shippingAddress: value, shippingProvince: '', shippingCity: '', shippingDistrict: '' };
      }
      if (regionFieldOrder.includes(key) && key !== 'shippingAddress' && value) {
        return { ...current, shippingAddress: '', [key]: value };
      }
      return { ...current, [key]: value };
    });
    invalidatePreview();
  }

  async function saveTemplateMapping() {
    if (!templateBinding || !warehouseId || !templateDraftChanged) return;
    if (!selectedHeader || !recognitionComplete) {
      const validationMessage = '请完成唯一身份、数量和出库日期映射，并清除重复选择或地域映射冲突。';
      setMessage(validationMessage);
      notification.warning(validationMessage, { dedupeKey: 'outbound-import-template-validation' });
      return;
    }
    setTemplateSaving(true);
    try {
      const response = await updateWarehouseImportTemplate(warehouseId, 'outbound', {
        expectedBindingVersion: templateBinding.bindingVersion,
        name: templateBinding.template.name,
        sourceFilename: sourceFilename || templateBinding.template.sourceFilename,
        sheetName,
        headerRow: selectedHeader.rowNo,
        columns: selectedHeader.columns,
        fields
      });
      setTemplateBinding(response.data);
      setSelectedTemplateId(response.data.templateId);
      setFields(response.data.template.fields);
      setTemplateUnlocked(false);
      setMessage(null);
      notification.success(`模板对应关系已保存为 V${response.data.template.version}，本次检查将使用新版本。`, {
        dedupeKey: `outbound-import-template-saved:${warehouseId}`
      });
    }
    catch (error) {
      const errorMessage = getApiErrorMessage(error, '模板对应关系保存失败，请重新加载后再试。');
      setMessage(errorMessage);
      notifyApiError(error, errorMessage, { dedupeKey: 'outbound-import-template-save' });
    }
    finally {
      setTemplateSaving(false);
    }
  }

  const runPreview = useCallback(async (input: PreviewInput) => {
    setPreviewError(null);
    setLoading(true);
    const revision = requestRevision.current + 1;
    requestRevision.current = revision;
    setMessage(null);
    previewOperationRef.current?.operation.dismiss();
    const operation = beginAppOperation('正在上传并检查出库文件', { dedupeKey: 'outbound-import-preview' });
    previewOperationRef.current = { revision, operation };
    try {
      const response = await previewOutboundImportFile(input);
      if (revision !== requestRevision.current) {
        if (previewOperationRef.current?.revision === revision) {
          operation.dismiss();
          previewOperationRef.current = null;
        }
        return;
      }
      if (response.data.sourceFileId && response.data.sourceFileId !== input.sourceFileId) {
        skipNextAutoPreviewRef.current = true;
        setSourceFileId(response.data.sourceFileId);
        setSourceFileWarehouseId(input.warehouseId ?? null);
      }
      const completed = await waitForOutboundBatch(response.data, (batch) => {
        if (revision !== requestRevision.current) return;
        setPreview(batch);
        if (outboundBatchIsRunning(batch)) {
          operation.update({
            message: batch.status === 'processing' ? '文件已上传，正在分批检查…' : '正在后台完成导入…',
            progress: batch.processing?.progress ?? 0
          });
        }
      }, () => revision !== requestRevision.current);
      if (!completed || revision !== requestRevision.current) {
        if (previewOperationRef.current?.revision === revision) {
          operation.dismiss();
          previewOperationRef.current = null;
        }
        return;
      }
      setPreview(completed);
      setPreviewOpen(true);
      const nonBlockingProblemCount = completed.validationErrors.filter((error) => error.nonBlocking).length;
      operation.update({
        durationMs: completed.confirmable ? undefined : 6_000,
        message: completed.confirmable
          ? nonBlockingProblemCount > 0
            ? `发现 ${nonBlockingProblemCount} 个非阻断问题行，将保留空值并继续导入。`
            : '检查通过，尚未写入数据，请点击确认导入。'
          : `发现待处理问题，先解决 ${unresolvedCount(completed)} 个问题。`,
        tone: completed.confirmable && nonBlockingProblemCount === 0 ? 'success' : 'warning',
        progress: 100
      });
      if (previewOperationRef.current?.revision === revision) {
        previewOperationRef.current = null;
      }
    } catch (error) {
      if (revision !== requestRevision.current) {
        if (previewOperationRef.current?.revision === revision) {
          operation.dismiss();
          previewOperationRef.current = null;
        }
        return;
      }
      const replacementId = replacementSourceFileId(error);
      if (replacementId) {
        setSourceFileId(replacementId);
        setSourceFileWarehouseId(input.warehouseId ?? null);
      }
      const errorMessage = sourceFileContentRetired(error)
        ? '该原始文件已被新上传替换，可查看已确认月度数据或重新选择文件。'
        : getApiErrorMessage(error, '出库导入检查失败，请检查文件名、权限或模板。');
      if (sourceFileContentRetired(error)) {
        setSourceFileId('');
        setSourceFileRetired(true);
      }
      setPreview(null);
      setPreviewOpen(false);
      operation.dismiss();
      if (previewOperationRef.current?.revision === revision) {
        previewOperationRef.current = null;
      }
      setPreviewError(errorMessage);
      notifyApiError(error, errorMessage, { dedupeKey: 'outbound-import-preview' });
    } finally {
      if (revision === requestRevision.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!previewInput || loading || templateLoading || templateSaving || confirming) return;
    if (skipNextAutoPreviewRef.current) {
      skipNextAutoPreviewRef.current = false;
      lastAutoPreviewInputRef.current = previewInput;
      return;
    }
    if (lastAutoPreviewInputRef.current === previewInput) return;
    lastAutoPreviewInputRef.current = previewInput;
    void runPreview(previewInput);
  }, [previewInput, loading, templateLoading, templateSaving, confirming, runPreview]);

  async function runConfirm(confirmedPendingGoodsCodes: string[], confirmScopeOverwrite: boolean, queryOnly = false) {
    if (confirming || (!queryOnly && confirmationUncertain)) return;
    if (!preview || (!queryOnly && !preview.confirmable)) {
      notification.warning(preview ? `先解决 ${unresolvedCount(preview)} 个未匹配。` : '请先完成文件检查。', { dedupeKey: 'outbound-import-confirm-blocked' });
      return;
    }
    setConfirming(true);
    setMessage(null);
    const operation = beginAppOperation('正在确认出库导入', { dedupeKey: 'outbound-import-confirm' });
    let confirmedPreview: OutboundImportPreview | null = null;
    try {
      let initial: OutboundImportPreview;
      if (queryOnly) {
        initial = (await getOutboundImportBatch(preview.batchId)).data;
        setUncertainConfirmationBatchId(null);
      } else {
        try {
          initial = (await confirmOutboundImport(preview.batchId, confirmedPendingGoodsCodes, confirmScopeOverwrite)).data;
        } catch (error) {
          if (!confirmationResponseIsUncertain(error)) throw error;
          // A lost HTTP response does not roll back server work. Read the same
          // batch and resume polling; never automatically replay the write.
          setUncertainConfirmationBatchId(preview.batchId);
          operation.update({ message: '确认响应中断，正在核对服务器上的导入结果…' });
          initial = (await getOutboundImportBatch(preview.batchId)).data;
          if (!outboundBatchIsRunning(initial) && initial.status !== 'confirmed') {
            setPreview(initial);
            throw error;
          }
        }
      }
      const completed = await waitForOutboundBatch(initial, (batch) => {
        setPreview(batch);
        if (outboundBatchIsRunning(batch)) {
          operation.update({
            message: batch.status === 'reconciling' ? '数据已写入，正在更新销售核对结果…' : '正在分批写入出库数据…',
            progress: batch.processing?.progress ?? 0
          });
        }
      });
      if (!completed) return;
      if (completed.status !== 'confirmed') throw new ApiError(409, 'OUTBOUND_IMPORT_NOT_CONFIRMED', '本次导入尚未完成，请检查批次状态后重试。');
      setUncertainConfirmationBatchId(null);
      setPreview(completed);
      const receipt = amountReceipt(completed);
      const incremental = completed.writeMode === 'incremental';
      const completedMessage = incremental
        ? `增量导入已完成；新增或更新的明细已生效，归档 ${completed.supersededRows ?? 0} 行旧明细。${receipt.title}。`
        : `出库导入已完成；已更新当前范围，并覆盖 ${completed.overwriteImpact.totalRows} 行有效数据。${receipt.title}。`;
      operation.update({ message: completedMessage, tone: 'success', progress: 100 });
      confirmedPreview = completed;
    } catch (error) {
      if (error instanceof ApiError && error.code === 'OUTBOUND_IMPORT_COMPLETED_ELSEWHERE') {
        // The other batch may have finished after this preview was opened. Read
        // the retained batch once; never retry its confirmation automatically.
        try {
          setPreview((await getOutboundImportBatch(preview.batchId)).data);
          setPreviewOpen(true);
          setUncertainConfirmationBatchId(null);
        } catch { /* Keep the original rejection visible if the read also fails. */ }
      }
      if (confirmationResponseIsUncertain(error) || (error instanceof ApiError && error.code === 'OUTBOUND_IMPORT_BACKGROUND_TIMEOUT')) {
        setUncertainConfirmationBatchId(preview.batchId);
      }
      const errorMessage = getApiErrorMessage(error, '确认导入失败，请检查批次状态或锁账状态。');
      operation.dismiss();
      notifyApiError(error, errorMessage, { dedupeKey: 'outbound-import-confirm' });
    } finally {
      setConfirming(false);
    }
    if (confirmedPreview) {
      onConfirmed?.(confirmedPreview);
    }
  }

  function closePreviewWindow() {
    setPreviewOpen(false);
  }

  function renderMappingField(field: (typeof importFieldDefinitions)[number]) {
    const value = fields[field.key] ?? '';
    const required = Boolean(field.required || (sourceIdentityRequired && sourceIdentityFieldKeys.includes(field.key)));
    const lockedIdentityMapping = sourceIdentityRequired && sourceIdentityFieldKeys.includes(field.key);
    const templateValue = templateBinding?.template.fields[field.key] ?? '';
    const systemRecognized = !templateUnlocked && Boolean(value) && value !== templateValue && lockedIdentityMapping;
    const mappingStatus = !templateUnlocked
      ? systemRecognized ? '系统识别' : value ? '模板选择' : required ? '模板缺少选择' : '模板不读取'
      : value === templateValue ? value ? '当前模板' : '不读取' : value ? '待保存修改' : required ? '需要选择' : '待保存：不读取';
    return <div className="outbound-page__field-mapping-row" key={field.key}>
      <div><strong>{field.label}{required ? <span aria-hidden className="outbound-page__required"> *</span> : null}</strong><small>{field.description}</small></div>
      <Select ariaLabel={field.label} disabled={!templateUnlocked || templateSaving} onValueChange={(nextValue) => changeField(field.key, nextValue)} options={[...(lockedIdentityMapping ? [] : [{ label: '不匹配', value: '' }]), ...(selectedHeader?.columns ?? []).map((column) => ({ label: column, value: column }))]} placeholder="请选择来源列" value={value} />
      <StatusBadge label={mappingStatus} status={systemRecognized ? 'active' : templateUnlocked && value !== templateValue ? required && !value ? 'warning' : 'active' : value ? 'success' : required ? 'warning' : 'disabled'} size="sm" />
    </div>;
  }
  function locateSection(section: RefObject<HTMLElement | null>) {
    section.current?.scrollIntoView({ block: 'start', behavior: 'instant' });
    section.current?.focus({ preventScroll: true });
  }

  const importStage = preview?.status === 'confirmed' || confirming || preview?.confirmable ? 3 : !sourceFileId ? 0 : !recognitionComplete || templateUnlocked ? 1 : 2;

  const content = canView ? (
    <div className={`outbound-page${embedded ? ' outbound-page--embedded' : ''}`}>
      {embedded ? (
        !canImport ? <ActionGroup align="start" aria-label="出库导入状态"><StatusBadge label="历史只读" status="locked" size="sm" /></ActionGroup> : null
      ) : (
        <PageHeader
          description={canImport ? '选择数据范围并上传 xlsx，系统会按仓库当前模板读取工作表和字段。' : '查看历史仓库出库导入；上传、重新检查和确认操作需要出库导入操作权限。'}
          status={canImport ? undefined : '历史只读'}
          title={route?.title ?? '仓库出库导入'}
        />
      )}
      {canImport && !completedElsewhere ? <section aria-label="导入进度" className="outbound-page__progress">
        <WorkflowSteps orientation="horizontal" steps={['文件', '映射', '检查', '确认'].map((title, index) => ({ key: title, title: `${index + 1}. ${title}`, current: importStage === index }))} />
        {(!importRangeComplete || (inspection && (!recognitionComplete || templateUnlocked))) ? <FeedbackNotice tone="warning" title="自动检查尚缺条件">
          <ActionGroup align="start">
            {!importRangeComplete ? <Button onClick={() => locateSection(scopeSection)} variant="ghost">选择完整日期范围</Button> : null}
            {inspection && (!recognitionComplete || templateUnlocked) ? <Button onClick={() => locateSection(mappingSection)} variant="ghost">{templateUnlocked ? '保存映射并锁定模板' : hasDuplicateMapping ? '修正重复字段映射' : !regionMappingComplete ? '选择一种地域映射方式' : `补齐必填映射${requiredImportFields.filter((field) => !fields[field.key]).map((field) => ` · ${field.label}`).join('')}`}</Button> : null}
          </ActionGroup>
        </FeedbackNotice> : null}
      </section> : null}
      <OperationNotification message={message} tone={loading || confirming ? 'loading' : 'info'} />
      <OperationNotification message={warehouseError} title="仓库列表暂不可用" tone="warning" />
      {sourceArchiveError ? <ErrorState actions={<Button disabled={!sourceFile || archivingSource || Boolean(sourceFileId)} onClick={() => void retrySourceArchive()}>重试保存原始文件</Button>} description={sourceArchiveError} title="原始文件尚未归档" /> : null}
      {sourceFileRetired ? <FeedbackNotice tone="warning" title="原始文件已替换">该原始文件已被新上传替换，可查看已确认月度数据或重新选择文件。</FeedbackNotice> : null}
      {sourceWarehouseChangeBlocked ? <FeedbackNotice tone="warning" title="原始文件仍归属原仓库">当前原始文件已归档到原仓库；请重新选择文件后再切换仓库。</FeedbackNotice> : null}
      {previewError ? <ErrorState actions={<Button disabled={!previewInput || loading || templateLoading || templateSaving} onClick={() => { if (previewInput) void runPreview(previewInput); }}>重新检查</Button>} description={previewError} title="自动检查未完成" /> : null}
      {preview && !previewOpen && !loading ? <FeedbackNotice tone={preview.status === 'previewed' && !completedElsewhere ? 'warning' : 'info'} title={completedElsewhere ? '此文件已有完成记录' : confirmationUncertain ? '导入结果尚未核实' : preview.status === 'previewed' ? '尚未确认导入' : '检查结果已收起'}>检查结果已保留。<Button onClick={() => setPreviewOpen(true)}>查看检查结果</Button></FeedbackNotice> : null}
      <ImportPreviewWindow
        canRepreview={Boolean(previewInput) && !confirming && !confirmationUncertain}
        canWrite={canImport}
        confirming={confirming}
        confirmationUncertain={confirmationUncertain}
        embedded={embedded}
        onClose={closePreviewWindow}
        onConfirm={(confirmedPendingGoodsCodes, confirmScopeOverwrite) => void runConfirm(confirmedPendingGoodsCodes, confirmScopeOverwrite)}
        onQueryConfirmation={() => void runConfirm([], false, true)}
        onRepreview={() => { if (previewInput) void runPreview(previewInput); }}
        onViewRelatedBatch={(batchId) => {
          if (onOpenRelatedBatch) onOpenRelatedBatch(batchId);
          else navigateOutboundImport(`/sales/volume?import=1&batchId=${encodeURIComponent(batchId)}`);
        }}
        open={previewOpen}
        preview={preview}
        repreviewing={loading && previewOpen && Boolean(preview)}
      />
      {canImport && !completedElsewhere ? <section className="outbound-page__panel outbound-page__import-flow">
        <section ref={scopeSection} tabIndex={-1} className="outbound-page__flow-section" aria-label="选择导入范围和文件">
          <div className="outbound-page__batch-grid">
            <div className="outbound-page__mode-row">
              <div className="outbound-page__field"><span>导入日期范围</span><SegmentedControl ariaLabel="导入日期范围" onValueChange={changeScopeMode} options={[{ label: '按月份选择', value: 'month_range' }, { label: '精确日期', value: 'exact_date' }]} value={scopeMode} /></div>
              <div className="outbound-page__field"><span>写入方式</span><SegmentedControl ariaLabel="写入方式" onValueChange={changeWriteMode} options={[{ label: '增量导入', value: 'incremental' }, { disabled: !canReplaceScope, label: '覆盖数据', value: scopeMode === 'exact_date' ? 'replace_scope' : 'replace_month' }]} value={writeMode} /></div>
            </div>
            {scopeMode === 'month_range' ? <><FormField className="outbound-page__field" label="起始月份"><DatePicker ariaLabel="数据月份" mode="month" onValueChange={(value) => { const wasSingleMonth = monthFrom === monthTo; setMonthFrom(value); if (wasSingleMonth || value > monthTo) setMonthTo(value); setSettlementMonth(wasSingleMonth ? value : value === monthTo ? value : ''); if (writeMode !== 'incremental' && !wasSingleMonth && value !== monthTo) setWriteMode('incremental'); invalidatePreview(); }} value={monthFrom} /></FormField><FormField className="outbound-page__field" label="结束月份"><DatePicker ariaLabel="结束月份" min={monthFrom} mode="month" onValueChange={(value) => { setMonthTo(value); setSettlementMonth(value === monthFrom ? value : ''); if (writeMode !== 'incremental' && value !== monthFrom) setWriteMode('incremental'); invalidatePreview(); }} value={monthTo} /></FormField></> : <FormField className="outbound-page__field" label="精确日期"><DatePicker ariaLabel="精确导入日期" defaultView="exact" mode="range" onValueChange={(value) => { setExactRange(value); invalidatePreview(); }} value={exactRange} /></FormField>}
            <FormField className="outbound-page__field" label="导入仓库"><Select ariaLabel="导入仓库" loading={warehouseLoading} loadingLabel="加载仓库中" onValueChange={(value) => void changeWarehouse(value)} options={warehouseOptions} placeholder={warehouseError ? '仓库加载失败' : '选择导入仓库'} value={warehouseId} /></FormField>
            <div className="outbound-page__field"><span>当前模板</span><div className="outbound-page__upload-row">{templateBinding ? <strong>{templateBinding.template.name} · 第 {templateBinding.template.version} 版</strong> : null}<StatusBadge label={templateLoading ? '正在加载' : templateBinding ? '已锁定' : '尚未设置'} status={templateBinding ? 'locked' : 'warning'} size="sm" /></div></div>
          </div>
          <div className="outbound-page__file-card">
            <div><strong>{sourceFilename || '选择出库工作簿'}</strong><span>{sourceFilename ? archivingSource ? '正在保存原始文件。' : sourceFileId ? loading ? '正在按归档原件读取并检查工作簿。' : inspection ? '原始文件已归档，已按当前模板读取，检查结果请见上方。' : '原始文件已归档；等待选择导入仓库。' : sourceFileRetired ? '原始文件已被新上传替换，请重新选择文件。' : restoredConfirmableWithoutSource ? '此导入未保存原始文件，可继续处理已恢复的检查结果。' : '原始文件尚未归档，请重试。' : '支持 .xlsx，选择后会立即保存原件。'}</span></div>
            <div className="outbound-page__upload-row">
              <FilePicker accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" ariaLabel="选择仓库出库 xlsx 文件" disabled={archivingSource} files={sourceFile ? [sourceFile] : []} label={sourceFile ? '更换 xlsx 文件' : '选择 xlsx 文件'} leadingIcon={<Icons.FileUp aria-hidden size={16} />} loading={archivingSource} loadingLabel="正在保存" onFilesChange={(files) => { if (files[0]) void readWorkbook(files[0]); }} resetLabel="移除 xlsx 文件" selectionDisplay="none" />
              {sourceFileId && warehouseId && !inspection && !loading && !archivingSource ? <Button leadingIcon={<Icons.Eye aria-hidden size={16} />} onClick={() => void inspectWorkbook(sourceFilename, warehouseId, selectedTemplateId, templateBinding?.template, sourceFileId)}>重新读取</Button> : null}
            </div>
          </div>
        </section>
        {inspection ? <div className="outbound-page__mapping-workspace" aria-label="工作簿字段映射">
          <section ref={mappingSection} tabIndex={-1} className="outbound-page__recognition-summary" aria-label="当前模板匹配结果">
            <SectionHeader
              action={<>
                {!recognitionComplete ? <StatusBadge label="需要更新模板" status="warning" size="sm" /> : null}
                <Button leadingIcon={<Icons.Eye aria-hidden size={16} />} onClick={() => setMappingDrawerOpen(true)}>查看已有规则</Button>
              </>}
              headingLevel={3}
              meta={`${sheetName} · 第 ${headerRow ?? '—'} 行表头`}
              title="2. 模板匹配"
            />
          </section>
          <div className="outbound-page__recognition-settings" aria-label="字段映射选择">
          <SectionHeader
            action={<>
              {templateUnlocked || hasDuplicateMapping || !requiredMappingComplete || !regionMappingComplete ? <StatusBadge label={templateUnlocked ? '模板已解锁' : hasDuplicateMapping ? '存在重复映射' : '请完成必填与地域映射'} status={templateUnlocked ? 'warning' : hasDuplicateMapping ? 'danger' : 'warning'} size="sm" /> : null}
              {canManageTemplate && templateBinding ? templateUnlocked
                ? <><Button disabled={templateSaving} onClick={() => { setTemplateUnlocked(false); setFields(templateBinding.template.fields); setSheetName(templateBinding.template.sheetName); setHeaderRow(templateBinding.template.headerRow); }} variant="secondary">取消修改</Button><Button disabled={!templateDraftChanged} loading={templateSaving} loadingLabel="正在保存" onClick={() => void saveTemplateMapping()} variant="primary">保存映射</Button></>
                : <Button onClick={() => setUnlockConfirmOpen(true)} variant="secondary">解锁并修改模板</Button>
                : null}
            </>}
            headingLevel={3}
            meta={templateUnlocked ? '已解锁；保存后更新当前仓库模板' : canManageTemplate ? '当前模板已锁定' : '当前模板已锁定 · 需仓库管理权限才能修改'}
            title="字段映射"
          />
          <div className="outbound-page__workbook-grid">
            <FormField className="outbound-page__field" label="工作表"><Select ariaLabel="工作表" disabled={!templateUnlocked || templateSaving} onValueChange={selectSheet} options={inspection.sheets.map((sheet) => ({ label: sheet.name, value: sheet.name }))} value={sheetName} /></FormField>
            <FormField className="outbound-page__field" label="表头行"><Select ariaLabel="表头行" disabled={!templateUnlocked || templateSaving} onValueChange={selectHeaderRow} options={(selectedSheet?.headerCandidates ?? []).map((candidate) => ({ label: `${selectedSheet?.name === templateBinding?.template.sheetName && candidate.rowNo === templateBinding?.template.headerRow ? '当前模板 · ' : '可选表头 · '}第 ${candidate.rowNo} 行：${candidate.columns.slice(0, 3).join(' / ')}`, value: String(candidate.rowNo) }))} placeholder="选择表头所在行" value={headerRow ? String(headerRow) : ''} /></FormField>
          </div>
          {selectedHeader ? <section aria-label="字段映射" className="outbound-page__mapping-section">
            <div className="outbound-page__field-mapping-list">
              {requiredImportFields.map(renderMappingField)}
              <Disclosure key={hasDuplicateMapping || !regionMappingComplete ? 'attention' : 'optional'} title="选填字段映射" defaultOpen={hasDuplicateMapping || !regionMappingComplete}>
                {importFieldDefinitions.filter((field) => !requiredImportFields.includes(field)).map(renderMappingField)}
              </Disclosure>
            </div>
          </section> : <FeedbackNotice tone="warning" title="当前模板未匹配">工作簿与当前模板的工作表或表头行不一致，请更新模板或更换文件。</FeedbackNotice>}
          </div>
          <div className="outbound-page__check-bar"><div><strong>自动检查数据</strong><span>{templateUnlocked ? '请先保存映射并重新锁定，系统将自动检查。' : !importRangeComplete ? '请先选择完整的导入日期范围。' : !recognitionComplete ? '当前模板未匹配，请先完成模板对应关系。' : loading ? '正在自动检查数据…' : preview ? '检查结果已生成；确认导入后数据才会生效。' : '上传文件后将自动检查。'}</span></div></div>
        </div> : null}
      </section> : (
        <section className="outbound-page__panel">
          <SectionHeader
            action={<Button onClick={() => navigateOutboundImport('/sales/data-import')}>返回导入</Button>}
            meta="请从销售数据导入中心选择一次导入；这里不展示源文件行、签名或敏感标识字段。"
            title="历史导入"
          />
        </section>
      )}

      {!preview && !canImport ? (
        <EmptyState
          description="请返回销售数据导入中心，选择历史导入记录查看。"
          title="尚未选择历史导入"
        />
      ) : null}

      {canImport ? <MatchedMappingsDrawer onClose={() => setMappingDrawerOpen(false)} open={mappingDrawerOpen} /> : null}
      <ConfirmDialog
        cancelDisabled={pendingNavigation?.canCancel === false}
        cancelText="继续确认"
        confirmText={currentBatchId ? '保留并离开' : '离开'}
        description={currentBatchId ? '本次数据尚未完成导入。检查结果已保留，可从导入记录继续确认。' : '当前文件尚未导入，离开后需要重新选择文件。'}
        loading={importBusy}
        onCancel={() => { pendingNavigation?.cancel(); setPendingNavigation(null); }}
        onConfirm={() => { const navigation = pendingNavigation; setPendingNavigation(null); navigation?.proceed(); }}
        open={Boolean(pendingNavigation)}
        title="出库数据尚未导入"
      />
      <ConfirmDialog
        confirmText="确认解锁"
        description="解锁后可以修改本次工作簿的工作表、表头和字段对应关系。保存会为该仓库生成新的出库模板版本，并同步更新当前绑定；历史导入仍保留原版本。"
        onCancel={() => setUnlockConfirmOpen(false)}
        onConfirm={() => {
          setUnlockConfirmOpen(false);
          setTemplateUnlocked(true);
          invalidatePreview();
          setMessage('模板已解锁；修改完成后请保存并重新锁定。');
        }}
        open={unlockConfirmOpen}
        risk="normal"
        title="解锁并修改当前模板"
      />
      <ConfirmDialog
        confirmText="继续使用覆盖模式"
        description={`覆盖后，${warehouseOptions.find((option) => option.value === warehouseId)?.label ?? '所选仓库'} ${scopeMode === 'exact_date' ? `${dateFrom} 至 ${dateTo}` : monthFrom || '所选月份'} 的原有记录将以本次上传文件为准，范围外记录不受影响。系统不会比较新旧明细，但仍会检查新文件、货品、店铺、金额和月结状态。`}
        onCancel={() => setOverwriteConfirmOpen(false)}
        onConfirm={() => {
          setOverwriteConfirmOpen(false);
          setSettlementMonth(scopeMode === 'month_range' ? monthFrom : '');
          setWriteMode(scopeMode === 'exact_date' ? 'replace_scope' : 'replace_month');
          invalidatePreview();
          setMessage('已选择覆盖导入；检查通过后需进行二次确认。');
        }}
        open={overwriteConfirmOpen}
        risk="danger"
        title="确认使用覆盖数据"
      />
    </div>
  ) : (
    <div className="outbound-page">
      <NoPermissionState description="当前角色不能查看仓库出库导入" requiredPermission={viewPermission} />
    </div>
  );

  return content;
}

export function OutboundImportPage({ route }: { route?: RouteDefinition }) {
  const params = new URLSearchParams(window.location.search);
  const restoreBatchId = params.get('batchId')?.trim() ?? '';
  const restoreSourceFileId = params.get('pendingImportSourceFileId')?.trim() ?? '';
  const restoreSourceFilename = params.get('pendingImportSourceFilename')?.trim() ?? '';
  const restoreWarehouseId = params.get('pendingImportSourceWarehouseId')?.trim() ?? '';
  return (
    <AppShell activeCenter={route?.centerId ?? 'sales'} activePage={route?.pageId ?? 'sales-volume'} navModel={appNavCenters} permissions={getRuntimePermissions()}>
      <OutboundImportWorkspace key={restoreBatchId || restoreSourceFileId || '__new__'} restoreBatchId={restoreBatchId} restoreSourceFileId={restoreSourceFileId} restoreSourceFilename={restoreSourceFilename} restoreWarehouseId={restoreWarehouseId} route={route} />
    </AppShell>
  );
}
