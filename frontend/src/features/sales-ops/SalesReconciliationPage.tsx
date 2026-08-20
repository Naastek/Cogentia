import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Download, Save, Scissors, Settings2 } from 'lucide-react';
import writeExcelFile from 'write-excel-file/browser';
import {
  AppShell,
  Button,
  ConfirmDialog,
  DateText,
  DetailDrawer,
  FeedbackNotice,
  FormField,
  InfoTooltip,
  Input,
  KpiCard,
  ListPagePattern,
  MoneyText,
  OperationNotification,
  Select,
  StatusBadge,
  type Column,
  type FilterBarProps
} from '@ds';
import { ApiError } from '../../api/client';
import { appNavCenters, type RouteDefinition } from '../../app/routes';
import { notifyApiError } from '../../app/feedbackAdapter';
import {
  createOutboundRemarkOption,
  getOutboundReconciliationSummary,
  listOutboundDashboardFilters,
  listOutboundDashboardExportLines,
  listOutboundDashboardLines,
  listOutboundRemarkOptions,
  saveOutboundLineRemark,
  saveOutboundAmountAllocations,
  updateOutboundRemarkOption,
  type OutboundDashboardFilterOptions,
  type OutboundDashboardLine,
  type OutboundDashboardLineFilters,
  type OutboundRemarkOption,
  type OutboundConfigurableReconciliationAmountRule,
  type OutboundReconciliationAmountRule,
  type OutboundReconciliationSummary
} from '../../api/services/outbound';
import { getRuntimePermissions, hasAnyPermission, usePermission } from '@lib/permission';
import './SalesReconciliationPage.css';

const PAGE_SIZE = 50;
const ANY_REMARK_FILTER = '__set__';
const NO_REMARK_FILTER = '__none__';
const emptyFilterOptions: OutboundDashboardFilterOptions = { warehouses: [], shops: [], products: [], salesUnits: [] };
const emptySummary: OutboundReconciliationSummary = {
  totalRows: 0,
  importedAmountCents: 0,
  reconciledAmountCents: 0,
  differenceCents: 0,
  unresolvedAmountRows: 0,
  involvedOrderCount: 0,
  reconciledOrderCount: 0,
  pendingOrderCount: 0,
  statisticsSource: 'draft'
};
const amountRuleOptions: Array<{ value: OutboundConfigurableReconciliationAmountRule; label: string }> = [
  { value: 'keep_source', label: '使用导入金额（默认）' },
  { value: 'manual_actual', label: '填写实际收款' },
  { value: 'manual_refund', label: '填写退款金额' },
  { value: 'zero', label: '金额归零' }
];

const amountRuleHints: Record<OutboundReconciliationAmountRule, string> = {
  keep_source: '不调整金额；普通订单使用导入金额，拆包订单使用分配到该行的金额。',
  manual_actual: '逐笔填写最终实际收到的金额。',
  manual_refund: '逐笔填写正数退款金额，系统会从该行的导入分配金额中扣减。',
  zero: '该行对账金额自动归 0。',
  negate_source: '旧规则：整笔金额记为负数。请改为新的金额处理方式。',
  manual: '旧规则：逐笔填写最终对账金额。请改为“填写实际收款”或“填写退款金额”。'
};

function isConfigurableRule(rule: OutboundReconciliationAmountRule): rule is OutboundConfigurableReconciliationAmountRule {
  return rule === 'keep_source' || rule === 'manual_actual' || rule === 'manual_refund' || rule === 'zero';
}

function isManualEntryRule(rule: OutboundReconciliationAmountRule) {
  return rule === 'manual_actual' || rule === 'manual_refund' || rule === 'manual';
}

function settingsRuleOptions(rule: OutboundReconciliationAmountRule) {
  if (isConfigurableRule(rule)) return amountRuleOptions;
  return [{ value: rule, label: rule === 'negate_source' ? '旧规则：整额负数冲减（请更新）' : '旧规则：手动填写对账金额（请更新）' }, ...amountRuleOptions];
}

type LineDraft = {
  optionId: string;
  amountText: string;
  dirty: boolean;
};

function optionRule(option?: OutboundRemarkOption): OutboundReconciliationAmountRule {
  return option?.amountRule ?? 'keep_source';
}

function automaticAmount(rule: OutboundReconciliationAmountRule, allocationCents: number) {
  if (rule === 'negate_source') return -Math.abs(allocationCents);
  if (rule === 'zero') return 0;
  return allocationCents;
}

function moneyInput(cents: number | undefined) {
  return cents === undefined ? '' : (cents / 100).toFixed(2);
}

function rowAmountInput(row: OutboundDashboardLine) {
  if (row.amountInputCents !== undefined) return row.amountInputCents;
  if (row.amountRule === 'manual_refund' && row.reconciledAmountCents !== undefined) {
    return (row.importedAllocationCents ?? 0) - row.reconciledAmountCents;
  }
  if (row.amountRule === 'manual') return row.reconciledAmountCents;
  return row.reconciledAmountCents;
}

function parseMoneyInput(value: string, label: string) {
  const normalized = value.trim();
  if (!/^-?\d+(?:\.\d{1,2})?$/.test(normalized)) throw new Error(`${label}必须是最多两位小数的有效金额。`);
  const cents = Math.round(Number(normalized) * 100);
  if (!Number.isSafeInteger(cents)) throw new Error(`${label}超出安全范围。`);
  return cents;
}

type ReconciliationFilterValue = Record<string, unknown> & {
  month?: string;
  warehouseId?: string;
  shopId?: string;
  salesUnitId?: string;
  amountIssue?: '' | 'any' | 'missing' | 'conflict';
  remarkOptionId?: string;
  search?: string;
};

function twoDigits(value: number) {
  return String(value).padStart(2, '0');
}

function currentMonth() {
  const now = new Date();
  return `${now.getFullYear()}-${twoDigits(now.getMonth() + 1)}`;
}

function validMonth(value: string | null) {
  return value && /^\d{4}-(0[1-9]|1[0-2])$/.test(value) ? value : currentMonth();
}

function monthRange(month: string) {
  const [year, monthNumber] = month.split('-').map(Number);
  const lastDay = new Date(year, monthNumber, 0).getDate();
  return {
    from: `${year}-${twoDigits(monthNumber)}-01`,
    to: `${year}-${twoDigits(monthNumber)}-${twoDigits(lastDay)}`
  };
}

function initialFilters(): ReconciliationFilterValue {
  const params = new URLSearchParams(window.location.search);
  const value: ReconciliationFilterValue = { month: validMonth(params.get('month')) };
  for (const key of ['warehouseId', 'shopId', 'salesUnitId', 'remarkOptionId', 'search'] as const) {
    const next = params.get(key)?.trim();
    if (next) value[key] = next;
  }
  const amountIssue = params.get('amountIssue');
  if (amountIssue === 'any' || amountIssue === 'missing' || amountIssue === 'conflict') value.amountIssue = amountIssue;
  return value;
}

function initialPage() {
  const page = Number(new URLSearchParams(window.location.search).get('page'));
  return Number.isSafeInteger(page) && page > 0 ? page : 1;
}

function textFilter(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

function shopDisplayName(shop: unknown, platform: unknown) {
  const name = textFilter(shop) || '未关联店铺';
  const platformName = textFilter(platform);
  return platformName ? `${name} · ${platformName}` : name;
}

function amountStatusLabel(status?: OutboundDashboardLine['amountStatus']) {
  if (status === 'included') return '已计入';
  if (status === 'package_shared') return '包裹计入一次';
  if (status === 'conflict') return '待处理冲突';
  return '缺少金额';
}

function amountStatusSemantic(status?: OutboundDashboardLine['amountStatus']) {
  if (status === 'included' || status === 'package_shared') return 'active';
  if (status === 'conflict') return 'warning';
  return 'pending';
}

function serverFilters(filters: ReconciliationFilterValue, page: number): OutboundDashboardLineFilters {
  const month = validMonth(textFilter(filters.month));
  const range = monthRange(month);
  const amountIssue = textFilter(filters.amountIssue);
  return {
    dateFrom: range.from,
    dateTo: range.to,
    warehouseId: textFilter(filters.warehouseId),
    shopId: textFilter(filters.shopId),
    salesUnitId: textFilter(filters.salesUnitId),
    remarkOptionId: textFilter(filters.remarkOptionId),
    search: textFilter(filters.search),
    ...(amountIssue === 'any' || amountIssue === 'missing' || amountIssue === 'conflict' ? { amountIssue } : {}),
    page,
    pageSize: PAGE_SIZE
  };
}

function syncQuery(filters: ReconciliationFilterValue, page: number) {
  const url = new URL(window.location.href);
  for (const key of ['month', 'warehouseId', 'shopId', 'salesUnitId', 'amountIssue', 'remarkOptionId', 'search'] as const) {
    const value = textFilter(filters[key]);
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
  }
  if (page > 1) url.searchParams.set('page', String(page));
  else url.searchParams.delete('page');
  window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
}

async function loadAllLines(filters: OutboundDashboardLineFilters) {
  return (await listOutboundDashboardExportLines(filters)).data;
}

function sourceHeadersForRows(rows: OutboundDashboardLine[]) {
  const headers = new Set<string>();
  for (const row of rows) for (const header of Object.keys(row.sourceValues ?? {})) headers.add(header);
  return [...headers];
}

function sourceCell(value: unknown) {
  return value === undefined || value === null ? '' : String(value);
}

async function exportStatement(rows: OutboundDashboardLine[], month: string, canViewAmounts: boolean) {
  const sourceHeaders = sourceHeadersForRows(rows);
  const header = ['出库日期', '仓库', '系统单号', '明细子单号', '店铺 · 平台', '出库单号', '订单号', '快递单号', '货品编号', '货品名称', '数量', ...sourceHeaders.map((value) => `原表 · ${value}`), '对账项目', '项目更新人', '项目更新时间'];
  if (canViewAmounts) header.push('导入金额', '导入分配金额', '对账金额', '金额差异', '金额状态');
  header.push('来源文件');
  const data = rows.map((row) => {
    const values: Array<string | number> = [
      row.outboundDate,
      row.warehouseName,
      row.systemOrderNo || '',
      row.sourceSubOrderNo || '',
      shopDisplayName(row.shopName, row.shopPlatform),
      row.sourceDocumentNo || '',
      row.orderNo || '',
      row.expressNo || '',
      row.salesUnitCode || row.sourceSkuCode || '',
      row.salesUnitName || row.sourceProductName || '',
      row.quantity,
      ...sourceHeaders.map((header) => sourceCell(row.sourceValues?.[header])),
      row.remarkLabel || '',
      row.remarkUpdatedBy || '',
      row.remarkUpdatedAt || ''
    ];
    if (canViewAmounts) values.push(
      row.amountCents === undefined ? '' : row.amountCents / 100,
      row.importedAllocationCents === undefined ? '' : row.importedAllocationCents / 100,
      row.reconciledAmountCents === undefined ? '' : row.reconciledAmountCents / 100,
      row.reconciliationDifferenceCents === undefined ? '' : row.reconciliationDifferenceCents / 100,
      amountStatusLabel(row.amountStatus)
    );
    values.push(row.sourceFilename);
    return values;
  });
  await writeExcelFile([header, ...data], {
    sheet: '月度出库对账',
    columns: header.map((title) => ({ width: Math.max(12, Math.min(28, title.length + 10)) }))
  }).toFile(`月度出库对账_${month}.xlsx`);
}

function ProjectSettingsDrawer({
  onClose,
  onCreated,
  onUpdated,
  open,
  options
}: {
  onClose: () => void;
  onCreated: (option: OutboundRemarkOption) => void;
  onUpdated: (option: OutboundRemarkOption) => void;
  open: boolean;
  options: OutboundRemarkOption[];
}) {
  const [drafts, setDrafts] = useState<Record<string, { label: string; amountRule: OutboundReconciliationAmountRule }>>({});
  const [newProject, setNewProject] = useState({ label: '', amountRule: 'keep_source' as OutboundConfigurableReconciliationAmountRule });
  const [pendingId, setPendingId] = useState<string>();
  const [error, setError] = useState<string>();
  const [changeConfirmation, setChangeConfirmation] = useState<{
    optionId: string;
    draft: { label: string; amountRule: OutboundConfigurableReconciliationAmountRule };
    automaticLineCount: number;
    manualLineCount: number;
  }>();

  useEffect(() => {
    setDrafts(Object.fromEntries(options.map((option) => [option.id, {
      label: option.label,
      amountRule: option.amountRule
    }])));
  }, [options]);

  function projectChanged(option: OutboundRemarkOption, draft: { label: string; amountRule: OutboundReconciliationAmountRule }) {
    return draft.label.trim() !== option.label
      || draft.amountRule !== option.amountRule;
  }

  async function createProject() {
    if (!newProject.label.trim()) {
      setError('请输入新项目名称。');
      return;
    }
    setPendingId('__new__');
    setError(undefined);
    try {
      const response = await createOutboundRemarkOption({ ...newProject, label: newProject.label.trim() });
      onCreated(response.data);
      setNewProject({ label: '', amountRule: 'keep_source' });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '新增项目失败，请重试。');
    } finally {
      setPendingId(undefined);
    }
  }

  async function saveProject(optionId: string) {
    const draft = drafts[optionId];
    if (!draft?.label.trim()) {
      setError('项目名称不能为空。');
      return;
    }
    if (!isConfigurableRule(draft.amountRule)) {
      setError('请选择新的金额处理方式后再保存。');
      return;
    }
    const nextDraft = { label: draft.label.trim(), amountRule: draft.amountRule };
    setPendingId(optionId);
    setError(undefined);
    try {
      const response = await updateOutboundRemarkOption(optionId, nextDraft);
      onUpdated(response.data);
    } catch (failure) {
      if (failure instanceof ApiError && failure.code === 'OUTBOUND_RECONCILIATION_PROJECT_CHANGE_CONFIRMATION_REQUIRED') {
        const details = failure.details && typeof failure.details === 'object' ? failure.details as Record<string, unknown> : {};
        setChangeConfirmation({
          optionId,
          draft: nextDraft,
          automaticLineCount: Number(details.automatic_line_count) || 0,
          manualLineCount: Number(details.manual_line_count) || 0
        });
        return;
      }
      setError(failure instanceof Error ? failure.message : '项目设置保存失败，请重试。');
    } finally {
      setPendingId(undefined);
    }
  }

  async function confirmProjectChange() {
    if (!changeConfirmation) return;
    setPendingId(changeConfirmation.optionId);
    setError(undefined);
    try {
      const response = await updateOutboundRemarkOption(changeConfirmation.optionId, {
        ...changeConfirmation.draft,
        confirmActiveDraftRecalculation: true
      });
      onUpdated(response.data);
      setChangeConfirmation(undefined);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '项目设置保存失败，请重试。');
    } finally {
      setPendingId(undefined);
    }
  }

  return (
    <DetailDrawer onClose={onClose} open={open} subtitle="设置每个项目的对账金额如何生成。规则变更会重算未锁账草稿；手工金额和已锁账月份不受影响。" title="对账项目设置" width="lg">
      <div className="sales-reconciliation__settings">
        {error ? <FeedbackNotice title="项目设置未保存" tone="error">{error}</FeedbackNotice> : null}
        <section aria-labelledby="new-project-title" className="sales-reconciliation__settings-card">
          <h3 id="new-project-title">新增对账项目</h3>
          <div className="sales-reconciliation__settings-grid">
            <FormField label="项目名称"><Input aria-label="新项目名称" maxLength={40} onChange={(event) => setNewProject((current) => ({ ...current, label: event.target.value }))} value={newProject.label} /></FormField>
            <FormField label="金额处理方式"><Select ariaLabel="新项目金额处理方式" onValueChange={(value) => setNewProject((current) => ({ ...current, amountRule: value as OutboundConfigurableReconciliationAmountRule }))} options={amountRuleOptions} value={newProject.amountRule} /></FormField>
          </div>
          <p className="sales-reconciliation__settings-rule-hint">{amountRuleHints[newProject.amountRule]}</p>
          <div className="sales-reconciliation__settings-actions">
            <Button loading={pendingId === '__new__'} loadingLabel="正在新增" onClick={() => void createProject()}>新增项目</Button>
          </div>
        </section>
        <section aria-labelledby="existing-project-title">
          <h3 id="existing-project-title">现有项目</h3>
          <div className="sales-reconciliation__settings-list">
            {options.map((option) => {
              const draft = drafts[option.id] ?? { label: option.label, amountRule: option.amountRule };
              const changed = projectChanged(option, draft);
              return (
                <article className="sales-reconciliation__settings-card" key={option.id}>
                  <div className="sales-reconciliation__settings-grid">
                    <FormField label="项目名称"><Input aria-label={`${option.label} 项目名称`} maxLength={40} onChange={(event) => setDrafts((current) => ({ ...current, [option.id]: { ...draft, label: event.target.value } }))} value={draft.label} /></FormField>
                    <FormField label="金额处理方式"><Select ariaLabel={`${option.label} 金额处理方式`} onValueChange={(value) => setDrafts((current) => ({ ...current, [option.id]: { ...draft, amountRule: value as OutboundReconciliationAmountRule } }))} options={settingsRuleOptions(draft.amountRule)} value={draft.amountRule} /></FormField>
                  </div>
                  <p className="sales-reconciliation__settings-rule-hint">{amountRuleHints[draft.amountRule]}</p>
                  <div className="sales-reconciliation__settings-actions">
                    {changed ? <StatusBadge label="未保存" size="sm" status="pending" /> : null}
                    <Button disabled={!changed} loading={pendingId === option.id} loadingLabel="正在保存" onClick={() => void saveProject(option.id)} variant="secondary">保存修改</Button>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      </div>
      <ConfirmDialog
        confirmText="应用新规则并重算"
        description={changeConfirmation
          ? `将重算 ${changeConfirmation.automaticLineCount} 行未锁账草稿；${changeConfirmation.manualLineCount} 行人工金额保持不变。已锁账月份不会变化。`
          : undefined}
        loading={Boolean(changeConfirmation && pendingId === changeConfirmation.optionId)}
        onCancel={() => setChangeConfirmation(undefined)}
        onConfirm={() => void confirmProjectChange()}
        open={Boolean(changeConfirmation)}
        title="确认更新活跃月份的对账规则？"
      />
    </DetailDrawer>
  );
}

function AllocationDrawer({ onClose, onSaved, row }: { onClose: () => void; onSaved: () => void; row: OutboundDashboardLine | null }) {
  const peers = row?.amountGroupPeers ?? [];
  const [values, setValues] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    const nextPeers = row?.amountGroupPeers ?? [];
    setValues(Object.fromEntries(nextPeers.map((peer) => [peer.id, moneyInput(peer.importedAllocationCents)])));
    setError(undefined);
  }, [row]);

  async function save() {
    if (!row?.amountGroupId) return;
    try {
      const allocations = peers.map((peer) => ({ lineId: peer.id, amountCents: parseMoneyInput(values[peer.id] ?? '', `${peer.salesUnitCode} 分配金额`) }));
      if (allocations.some((item) => item.amountCents < 0)) throw new Error('分配金额不能为负数。');
      const total = allocations.reduce((sum, item) => sum + item.amountCents, 0);
      if (total !== row.amountCents) throw new Error(`分配金额合计必须等于包裹导入金额 ${moneyInput(row.amountCents)} 元。`);
      setSaving(true);
      setError(undefined);
      await saveOutboundAmountAllocations(row.amountGroupId, allocations);
      onSaved();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '金额分配失败，请重试。');
    } finally {
      setSaving(false);
    }
  }

  return (
    <DetailDrawer footerActions={[{ key: 'save', label: '保存金额分配', loading: saving, onClick: () => void save() }]} onClose={onClose} open={Boolean(row)} subtitle={row ? `包裹导入金额 ${moneyInput(row.amountCents)} 元 · 分配后仍按行选择对账项目` : undefined} title="拆分包裹金额" width="lg">
      <div className="sales-reconciliation__allocation">
        {error ? <FeedbackNotice title="金额分配未保存" tone="error">{error}</FeedbackNotice> : null}
        <FeedbackNotice title="分配规则" tone="info">同一包裹所有明细的分配金额合计必须等于包裹导入金额；保存后，每行独立计算对账金额。</FeedbackNotice>
        {peers.map((peer) => (
          <div className="sales-reconciliation__allocation-row" key={peer.id}>
            <div><strong>{peer.salesUnitCode || '未关联货品'}</strong><span className="sales-reconciliation__secondary-text">{peer.salesUnitName} · 数量 {peer.quantity}</span></div>
            <FormField label="分配金额"><Input aria-label={`${peer.salesUnitCode} 分配金额`} inputMode="decimal" onChange={(event) => setValues((current) => ({ ...current, [peer.id]: event.target.value }))} value={values[peer.id] ?? ''} /></FormField>
          </div>
        ))}
      </div>
    </DetailDrawer>
  );
}

export function SalesReconciliationPage({ route }: { route?: RouteDefinition }) {
  const canViewAmounts = hasAnyPermission(['quote.field.view']);
  const canEdit = canViewAmounts && hasAnyPermission(['outbound.import', 'inventory.manage', 'salesData.import']);
  const canExport = usePermission('export.excel');
  const [filters, setFilters] = useState<ReconciliationFilterValue>(initialFilters);
  const [page, setPage] = useState(initialPage);
  const [rows, setRows] = useState<OutboundDashboardLine[]>([]);
  const [meta, setMeta] = useState({ total: 0, page: 1, pageSize: PAGE_SIZE });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [filterOptions, setFilterOptions] = useState<OutboundDashboardFilterOptions>(emptyFilterOptions);
  const [remarkOptions, setRemarkOptions] = useState<OutboundRemarkOption[]>([]);
  const [summary, setSummary] = useState<OutboundReconciliationSummary>(emptySummary);
  const [summaryLoading, setSummaryLoading] = useState(canViewAmounts);
  const [summaryError, setSummaryError] = useState<string>();
  const [summaryReloadToken, setSummaryReloadToken] = useState(0);
  const [optionsLoading, setOptionsLoading] = useState(true);
  const [optionsError, setOptionsError] = useState<string | null>(null);
  const pendingLineIdsRef = useRef(new Set<string>());
  const [pendingLineIds, setPendingLineIds] = useState<Set<string>>(() => new Set());
  const [lineDrafts, setLineDrafts] = useState<Record<string, LineDraft>>({});
  const [lineErrors, setLineErrors] = useState<Record<string, string>>({});
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [allocationRow, setAllocationRow] = useState<OutboundDashboardLine | null>(null);
  const [exporting, setExporting] = useState(false);
  const appliedServerFilters = useMemo(() => serverFilters(filters, page), [filters, page]);

  useEffect(() => {
    if (!canViewAmounts) return undefined;
    let active = true;
    setSummaryLoading(true);
    getOutboundReconciliationSummary(serverFilters(filters, 1))
      .then((response) => {
        if (!active) return;
        setSummary(response.data);
        setSummaryError(undefined);
      })
      .catch((failure) => {
        if (!active) return;
        setSummaryError('月度金额汇总暂不可用。');
        notifyApiError(failure, '月度金额汇总加载失败。', { dedupeKey: 'sales-reconciliation-summary' });
      })
      .finally(() => { if (active) setSummaryLoading(false); });
    return () => { active = false; };
  }, [canViewAmounts, filters, reloadToken, summaryReloadToken]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    listOutboundDashboardLines(appliedServerFilters)
      .then((response) => {
        if (!active) return;
        setRows(response.data);
        setMeta({
          total: response.meta?.total ?? response.data.length,
          page: response.meta?.page ?? page,
          pageSize: response.meta?.pageSize ?? PAGE_SIZE
        });
      })
      .catch((failure) => {
        if (!active) return;
        setRows([]);
        setError('月度出库对账加载失败，请稍后重试。');
        notifyApiError(failure, '月度出库对账加载失败，请稍后重试。', { dedupeKey: 'sales-reconciliation-load' });
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [appliedServerFilters, page, reloadToken]);

  useEffect(() => {
    let active = true;
    setOptionsLoading(true);
    Promise.all([listOutboundDashboardFilters(), listOutboundRemarkOptions()])
      .then(([filterResponse, remarkResponse]) => {
        if (!active) return;
        setFilterOptions(filterResponse.data);
        setRemarkOptions(remarkResponse.data);
        setOptionsError(null);
      })
      .catch((failure) => {
        if (!active) return;
        setOptionsError('部分筛选项暂不可用，仍可按月份和单号查询。');
        notifyApiError(failure, '对账筛选项加载失败。', { dedupeKey: 'sales-reconciliation-options' });
      })
      .finally(() => { if (active) setOptionsLoading(false); });
    return () => { active = false; };
  }, [reloadToken]);

  const replaceLineRemark = useCallback((lineId: string, next: Partial<OutboundDashboardLine>) => {
    setRows((current) => current.map((row) => row.id === lineId ? { ...row, ...next } : row));
  }, []);

  const currentDraft = useCallback((row: OutboundDashboardLine): LineDraft => lineDrafts[row.id] ?? {
    optionId: row.remarkOptionId ?? '',
    amountText: moneyInput(rowAmountInput(row)),
    dirty: false
  }, [lineDrafts]);

  const selectLineProject = useCallback((row: OutboundDashboardLine, optionId: string) => {
    const option = remarkOptions.find((item) => item.id === optionId);
    const rule = optionRule(option);
    const allocation = row.importedAllocationCents ?? 0;
    setLineDrafts((current) => ({
      ...current,
      [row.id]: {
        optionId,
        amountText: isManualEntryRule(rule) ? '' : moneyInput(automaticAmount(rule, allocation)),
        dirty: true
      }
    }));
    setLineErrors((current) => ({ ...current, [row.id]: '' }));
  }, [remarkOptions]);

  const changeLineAmount = useCallback((row: OutboundDashboardLine, amountText: string) => {
    const draft = currentDraft(row);
    setLineDrafts((current) => ({ ...current, [row.id]: { ...draft, amountText, dirty: true } }));
    setLineErrors((current) => ({ ...current, [row.id]: '' }));
  }, [currentDraft]);

  const persistRemark = useCallback(async (row: OutboundDashboardLine) => {
    if (!canEdit || pendingLineIdsRef.current.has(row.id)) return;
    const draft = currentDraft(row);
    const option = remarkOptions.find((item) => item.id === draft.optionId);
    const rule = optionRule(option);
    try {
      let amountInputCents: number | undefined;
      if (isManualEntryRule(rule)) {
        const label = rule === 'manual_refund' ? '退款金额' : rule === 'manual_actual' ? '实际收款金额' : '对账金额';
        amountInputCents = parseMoneyInput(draft.amountText, label);
        if (amountInputCents < 0) throw new Error(`${label}不能为负数。`);
      }
      pendingLineIdsRef.current.add(row.id);
      setPendingLineIds(new Set(pendingLineIdsRef.current));
      setLineErrors((current) => ({ ...current, [row.id]: '' }));
      const response = await saveOutboundLineRemark(row.id, { optionId: draft.optionId, ...(amountInputCents === undefined ? {} : { amountInputCents }) });
      replaceLineRemark(row.id, {
        remarkOptionId: response.data.remarkOptionId ?? '',
        remarkLabel: response.data.remarkLabel ?? '',
        amountRule: response.data.amountRule,
        importedAllocationCents: response.data.importedAllocationCents,
        amountInputCents: response.data.amountInputCents,
        reconciledAmountCents: response.data.reconciledAmountCents,
        reconciliationDifferenceCents: response.data.reconciliationDifferenceCents,
        amountIsManual: response.data.amountIsManual,
        remarkUpdatedBy: response.data.remarkUpdatedBy,
        remarkUpdatedAt: response.data.remarkUpdatedAt
      });
      setLineDrafts((current) => {
        const next = { ...current };
        delete next[row.id];
        return next;
      });
      setSummaryReloadToken((value) => value + 1);
    } catch (failure) {
      const message = failure instanceof Error ? failure.message : '该行对账未能保存，请重试。';
      setLineErrors((current) => ({ ...current, [row.id]: message }));
      notifyApiError(failure, message, { dedupeKey: `sales-reconciliation-line-${row.id}` });
    } finally {
      pendingLineIdsRef.current.delete(row.id);
      setPendingLineIds(new Set(pendingLineIdsRef.current));
    }
  }, [canEdit, currentDraft, remarkOptions, replaceLineRemark]);

  const mergeOption = useCallback((option: OutboundRemarkOption) => {
    setRemarkOptions((current) => [...current.filter((item) => item.id !== option.id), option]
      .sort((left, right) => left.label.localeCompare(right.label, 'zh-Hans-CN')));
  }, []);

  const sourceHeaders = useMemo(() => sourceHeadersForRows(rows), [rows]);
  const columns = useMemo<Array<Column<OutboundDashboardLine>>>(() => [
    { key: 'warehouseName', title: '仓库', minWidth: 170, frozen: 'left', sortable: true },
    { key: 'systemOrderNo', title: '系统单号', minWidth: 180, frozen: 'left', render: (row) => row.systemOrderNo || '—' },
    { key: 'sourceSubOrderNo', title: '明细子单号', minWidth: 180, render: (row) => row.sourceSubOrderNo || '—' },
    { key: 'sourceDocumentNo', title: '出库单号', minWidth: 180, render: (row) => row.sourceDocumentNo || '未填写' },
    { key: 'orderNo', title: '订单号', minWidth: 190, frozen: 'left', render: (row) => row.orderNo || '未填写' },
    { key: 'outboundDate', title: '出库日期', type: 'date', width: 124, sortable: true },
    { key: 'shopName', title: '店铺 · 平台', minWidth: 180, render: (row) => shopDisplayName(row.shopName, row.shopPlatform) },
    { key: 'expressNo', title: '快递单号', minWidth: 180, render: (row) => row.expressNo || '未填写' },
    { key: 'salesUnitCode', title: '货品编号', minWidth: 150, render: (row) => row.salesUnitCode || row.sourceSkuCode || '—' },
    { key: 'salesUnitName', title: '货品名称', minWidth: 180, render: (row) => row.salesUnitName || row.sourceProductName || '—' },
    { key: 'quantity', title: '数量', type: 'quantity', width: 96 },
    ...sourceHeaders.map((header, index) => ({
      key: `sourceValue-${index}`,
      title: `原表 · ${header}`,
      minWidth: 160,
      render: (row: OutboundDashboardLine) => sourceCell(row.sourceValues?.[header]) || '—'
    } as Column<OutboundDashboardLine>)),
    ...(canViewAmounts ? [{
      key: 'importedAllocationCents',
      title: '导入分配金额',
      width: 164,
      sensitive: true,
      render: (row: OutboundDashboardLine) => row.importedAllocationCents === undefined ? '—' : (
        <div className="sales-reconciliation__money-cell">
          <MoneyText value={row.importedAllocationCents / 100} />
          {row.amountStatus === 'package_shared' ? <small className="sales-reconciliation__secondary-text">包裹金额按行分配</small> : null}
        </div>
      )
    } as Column<OutboundDashboardLine>] : []),
    { key: 'remarkUpdatedBy', title: '项目更新人', minWidth: 140, render: (row) => row.remarkUpdatedBy || '—' },
    { key: 'remarkUpdatedAt', title: '项目更新时间', width: 172, render: (row) => <DateText format="datetime" value={row.remarkUpdatedAt} /> },
    { key: 'sourceFilename', title: '来源文件', minWidth: 220 },
    ...(canViewAmounts ? [{ key: 'amountStatus', title: '金额状态', width: 132, render: (row: OutboundDashboardLine) => <StatusBadge label={amountStatusLabel(row.amountStatus)} size="sm" status={amountStatusSemantic(row.amountStatus)} /> } as Column<OutboundDashboardLine>] : []),
    {
      key: 'remarkLabel',
      title: '对账项目',
      minWidth: 220,
      frozen: 'right',
      render: (row) => {
        if (!canEdit) return row.remarkLabel || '无对账项目';
        const draft = currentDraft(row);
        const identity = row.systemOrderNo && row.sourceSubOrderNo && row.sourceSkuCode
          ? `${row.systemOrderNo} / ${row.sourceSubOrderNo} / ${row.sourceSkuCode}`
          : row.expressNo || row.orderNo || row.id;
        return (
          <Select
            ariaLabel={`出库明细 ${identity} 的对账项目`}
            disabled={pendingLineIds.has(row.id)}
            menuFooter={<Button leadingIcon={<Settings2 aria-hidden size={16} />} onClick={() => setSettingsOpen(true)} type="button" variant="ghost">管理对账项目</Button>}
            onValueChange={(value) => selectLineProject(row, value)}
            options={[{ value: '', label: '无对账项目' }, ...remarkOptions.map((option) => ({ value: option.id, label: option.label }))]}
            value={draft.optionId}
          />
        );
      }
    },
    ...(canViewAmounts ? [{
      key: 'reconciledAmountCents',
      title: '金额处理',
      minWidth: 252,
      frozen: 'right',
      render: (row: OutboundDashboardLine) => {
        if (!canEdit) return row.reconciledAmountCents === undefined ? '—' : <MoneyText value={row.reconciledAmountCents / 100} />;
        const draft = currentDraft(row);
        const option = remarkOptions.find((item) => item.id === draft.optionId);
        const rule = optionRule(option);
        const preservedManualSnapshot = !draft.dirty && row.amountIsManual && row.amountRule !== undefined && row.amountRule !== rule;
        if (preservedManualSnapshot) {
          return (
            <div className="sales-reconciliation__money-cell">
              {row.reconciledAmountCents === undefined ? '—' : <MoneyText value={row.reconciledAmountCents / 100} />}
              <small className="sales-reconciliation__amount-hint">已保留规则变更前的人工对账金额；重新选择项目后才会应用新规则</small>
            </div>
          );
        }
        const editable = isManualEntryRule(rule);
        const amountLabel = rule === 'manual_refund' ? '退款金额' : rule === 'manual_actual' ? '实际收款金额' : '对账金额';
        const pending = pendingLineIds.has(row.id);
        return (
          <div className="sales-reconciliation__amount-editor">
            <div className="sales-reconciliation__amount-editor-row">
              <div className="sales-reconciliation__amount-input">
                <Input
                  aria-label={`出库明细 ${row.systemOrderNo || row.orderNo || row.id} 的${amountLabel}`}
                  disabled={pending}
                  inputMode="decimal"
                  onChange={(event) => changeLineAmount(row, event.target.value)}
                  placeholder={editable ? `${amountLabel}（元）` : undefined}
                  readOnly={!editable}
                  value={draft.amountText}
                />
                {!editable ? <InfoTooltip content="由所选项目规则自动计算" label="对账金额计算说明" /> : null}
              </div>
              <Button
                aria-label={`保存出库明细 ${row.systemOrderNo || row.orderNo || row.id} 的对账`}
                disabled={!draft.dirty || pending}
                leadingIcon={<Save aria-hidden size={16} />}
                loading={pending}
                loadingLabel="保存中"
                onClick={() => void persistRemark(row)}
                variant="secondary"
              >保存</Button>
            </div>
            {editable ? (
              <small className="sales-reconciliation__amount-hint">
                {rule === 'manual_refund'
                  ? `填写正数退款金额；系统从 ${moneyInput(row.importedAllocationCents ?? 0)} 元中扣减`
                  : rule === 'manual_actual'
                    ? '填写最终实际收到的金额'
                    : '旧规则：填写最终对账金额，请更新项目规则'}
              </small>
            ) : null}
            {lineErrors[row.id] ? <small className="sales-reconciliation__field-error" role="alert">{lineErrors[row.id]}</small> : null}
            {row.amountGroupId && (row.amountGroupPeers?.length ?? 0) > 1 ? (
              <Button className="sales-reconciliation__split-trigger" leadingIcon={<Scissors aria-hidden size={15} />} onClick={() => setAllocationRow(row)} variant="ghost">拆分包裹金额</Button>
            ) : null}
          </div>
        );
      }
    } as Column<OutboundDashboardLine>, {
      key: 'reconciliationDifferenceCents',
      title: '金额差异',
      width: 132,
      render: (row: OutboundDashboardLine) => row.reconciliationDifferenceCents === undefined ? '—' : <MoneyText value={row.reconciliationDifferenceCents / 100} />
    } as Column<OutboundDashboardLine>] : [])
  ], [canEdit, canViewAmounts, changeLineAmount, currentDraft, lineErrors, pendingLineIds, persistRemark, remarkOptions, selectLineProject, sourceHeaders]);

  const filterDefinitions = useMemo<FilterBarProps['filters']>(() => [
    { key: 'month', label: '对账月份', type: 'month', placeholder: '选择月份' },
    { key: 'warehouseId', label: '仓库', type: 'select', placeholder: optionsLoading ? '加载中' : '全部仓库', options: filterOptions.warehouses.map((item) => ({ label: item.name, value: item.id })) },
    { key: 'shopId', label: '店铺', type: 'select', placeholder: optionsLoading ? '加载中' : '全部店铺', options: filterOptions.shops.map((item) => ({ label: shopDisplayName(item.name, item.platform), value: item.id })) },
    { key: 'salesUnitId', label: '货品', type: 'select', placeholder: optionsLoading ? '加载中' : '全部货品', options: filterOptions.salesUnits.map((item) => ({ label: item.name, value: item.id })) },
    { key: 'remarkOptionId', label: '对账项目', type: 'select', options: [
      { label: '已设置项目', value: ANY_REMARK_FILTER },
      { label: '未设置项目', value: NO_REMARK_FILTER },
      ...remarkOptions.map((item) => ({ label: item.label, value: item.id }))
    ] },
    ...(canViewAmounts ? [{ key: 'amountIssue', label: '金额问题', type: 'select' as const, options: [
      { label: '全部待处理', value: 'any' },
      { label: '缺少金额', value: 'missing' },
      { label: '金额冲突', value: 'conflict' }
    ] }] : []),
    { key: 'search', label: '任意原表字段', type: 'search', placeholder: '输入单号、货品或原表内容' }
  ], [canViewAmounts, filterOptions, optionsLoading, remarkOptions]);

  function applyFilters(nextValue: Record<string, unknown>) {
    const next = { ...nextValue, month: validMonth(textFilter(nextValue.month)) } as ReconciliationFilterValue;
    setFilters(next);
    setPage(1);
    syncQuery(next, 1);
  }

  function changePage(nextPage: number) {
    setPage(nextPage);
    syncQuery(filters, nextPage);
  }

  async function exportCurrentStatement() {
    if (exporting) return;
    setExporting(true);
    try {
      const rowsToExport = await loadAllLines({ ...serverFilters(filters, 1), page: 1, pageSize: 100 });
      await exportStatement(rowsToExport, validMonth(textFilter(filters.month)), canViewAmounts);
    } catch (failure) {
      notifyApiError(failure, '对账明细导出失败，请重试。', { dedupeKey: 'sales-reconciliation-export' });
    } finally {
      setExporting(false);
    }
  }

  const reconciliationSummary = (
    <div className="sales-reconciliation__summary-stack">
      {canViewAmounts ? (
        <section aria-label="月度对账金额汇总" className="sales-reconciliation__summary-grid">
          <KpiCard format="money" loading={summaryLoading} title="导入分配金额" value={summary.importedAmountCents === null ? null : summary.importedAmountCents / 100} />
          <KpiCard format="money" loading={summaryLoading} title="对账金额" value={summary.reconciledAmountCents === null ? null : summary.reconciledAmountCents / 100} />
          <KpiCard format="money" loading={summaryLoading} status={summary.differenceCents ? 'warning' : 'normal'} title="金额差异" value={summary.differenceCents === null ? null : summary.differenceCents / 100} />
          <KpiCard format="quantity" loading={summaryLoading} status={summary.unresolvedAmountRows > 0 ? 'warning' : 'normal'} title="金额待处理" unit="行" value={summary.unresolvedAmountRows} />
          <KpiCard format="quantity" loading={summaryLoading} title="涉及订单" unit="单" value={summary.involvedOrderCount} />
          <KpiCard format="quantity" loading={summaryLoading} status={summary.pendingOrderCount > 0 ? 'warning' : 'normal'} title="已完成对账订单" unit="单" value={summary.reconciledOrderCount} />
          <KpiCard format="quantity" loading={summaryLoading} status={summary.pendingOrderCount > 0 ? 'warning' : 'normal'} title="待处理订单" unit="单" value={summary.pendingOrderCount} />
        </section>
      ) : null}
      {canViewAmounts ? <FeedbackNotice title={summary.statisticsSource === 'locked' ? '锁账统计' : '实时草稿统计'} tone="info">
        {summary.statisticsSource === 'locked' ? '本月已锁账，金额与订单统计使用冻结口径。' : '本月未锁账，金额与订单统计会随每次对账操作实时更新。'}
      </FeedbackNotice> : null}
      <OperationNotification message={summaryError} title="金额汇总暂不可用" tone="warning" />
      <OperationNotification message={optionsError} title="筛选项暂不可用" tone="warning" />
      {!canEdit ? <FeedbackNotice title="只读模式" tone="info">当前账号可以查看{canExport ? '和导出' : ''}对账明细，不能修改对账项目或对账金额。</FeedbackNotice> : null}
    </div>
  );

  const pagination = meta.total > meta.pageSize ? (
    <nav aria-label="月度出库对账分页" className="sales-reconciliation__pagination">
      <Button disabled={meta.page <= 1} onClick={() => changePage(Math.max(1, meta.page - 1))} variant="secondary">上一页</Button>
      <span>第 {meta.page} / {Math.ceil(meta.total / meta.pageSize)} 页，共 {meta.total} 行</span>
      <Button disabled={meta.page * meta.pageSize >= meta.total} onClick={() => changePage(meta.page + 1)} variant="secondary">下一页</Button>
    </nav>
  ) : null;

  return (
    <AppShell activeCenter={route?.centerId ?? 'sales'} activePage={route?.pageId ?? 'sales-reconciliation'} navModel={appNavCenters} permissions={getRuntimePermissions()}>
      <div className="sales-reconciliation-page">
        <ListPagePattern
          filters={{ filters: filterDefinitions, mode: 'apply', onChange: applyFilters, value: filters }}
          footer={pagination}
          header={{
            title: route?.title ?? '月度出库对账',
            description: '按出库明细选择对账项目并确认最终金额；包裹金额先分配到行，避免重复计入。',
            secondaryActions: [
              ...(canEdit ? [{ key: 'settings', label: '对账项目设置', icon: <Settings2 aria-hidden size={16} />, onClick: () => setSettingsOpen(true), variant: 'secondary' as const }] : []),
              ...(error ? [{ key: 'retry', label: '重新加载', onClick: () => setReloadToken((value) => value + 1), variant: 'secondary' as const }] : [])
            ]
          }}
          summary={reconciliationSummary}
          table={{
            columns,
            density: 'compact',
            emptyState: {
              title: '当前筛选没有出库对账记录',
              description: '请切换月份、仓库或清空其他筛选后重试。'
            },
            error: error ? { message: error } : null,
            loading,
            pagination: { ...meta, mode: 'paged' },
            preferenceKey: 'sales-ops.monthly-outbound-reconciliation',
            rowKey: 'id',
            rows,
            toolbar: {
              columnToggle: true,
              densityToggle: true,
              accessory: canExport ? (
                <Button
                  leadingIcon={<Download aria-hidden size={16} />}
                  loading={exporting}
                  loadingLabel="正在导出"
                  onClick={() => void exportCurrentStatement()}
                  variant="secondary"
                >
                  导出对账单
                </Button>
              ) : undefined
            }
          }}
        />
        <ProjectSettingsDrawer onClose={() => setSettingsOpen(false)} onCreated={mergeOption} onUpdated={(option) => {
          mergeOption(option);
          setReloadToken((value) => value + 1);
          setSummaryReloadToken((value) => value + 1);
        }} open={settingsOpen} options={remarkOptions} />
        <AllocationDrawer
          onClose={() => setAllocationRow(null)}
          onSaved={() => {
            setAllocationRow(null);
            setReloadToken((value) => value + 1);
            setSummaryReloadToken((value) => value + 1);
          }}
          row={allocationRow}
        />
      </div>
    </AppShell>
  );
}
