import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { Download, Plus } from 'lucide-react';
import writeExcelFile from 'write-excel-file/browser';
import {
  AppShell,
  Button,
  DateText,
  FeedbackNotice,
  FormField,
  Input,
  ListPagePattern,
  MoneyText,
  OperationNotification,
  Select,
  StatusBadge,
  type Column,
  type FilterBarProps
} from '@ds';
import { appNavCenters, type RouteDefinition } from '../../app/routes';
import { notifyApiError } from '../../app/feedbackAdapter';
import {
  createOutboundRemarkOption,
  listOutboundDashboardFilters,
  listOutboundDashboardExportLines,
  listOutboundDashboardLines,
  listOutboundRemarkOptions,
  saveOutboundLineRemark,
  type OutboundDashboardFilterOptions,
  type OutboundDashboardLine,
  type OutboundDashboardLineFilters,
  type OutboundRemarkOption
} from '../../api/services/outbound';
import { getRuntimePermissions, hasAnyPermission, usePermission } from '@lib/permission';
import './SalesReconciliationPage.css';

const PAGE_SIZE = 50;
const ANY_REMARK_FILTER = '__set__';
const NO_REMARK_FILTER = '__none__';
const emptyFilterOptions: OutboundDashboardFilterOptions = { warehouses: [], shops: [], products: [], salesUnits: [] };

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
  if (canViewAmounts) header.push('导入金额', '金额状态');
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
    if (canViewAmounts) values.push(row.amountCents === undefined ? '' : row.amountCents / 100, amountStatusLabel(row.amountStatus));
    values.push(row.sourceFilename);
    return values;
  });
  await writeExcelFile([header, ...data], {
    sheet: '月度出库对账',
    columns: header.map((title) => ({ width: Math.max(12, Math.min(28, title.length + 10)) }))
  }).toFile(`月度出库对账_${month}.xlsx`);
}

function RemarkEditor({
  canEdit,
  loading,
  onChange,
  onCreate,
  options,
  row
}: {
  canEdit: boolean;
  loading: boolean;
  onChange: (row: OutboundDashboardLine, optionId: string) => void;
  onCreate: (row: OutboundDashboardLine, label: string) => Promise<void>;
  options: OutboundRemarkOption[];
  row: OutboundDashboardLine;
}) {
  const inputId = useId();
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string>();
  const [submitting, setSubmitting] = useState(false);

  if (!canEdit) return row.remarkLabel || '—';
  const identity = row.systemOrderNo && row.sourceSubOrderNo && row.sourceSkuCode
    ? `${row.systemOrderNo} / ${row.sourceSubOrderNo} / ${row.sourceSkuCode}`
    : row.expressNo || row.orderNo || row.id;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const label = draft.trim();
    if (!label) {
      setError('请输入项目名称。');
      return;
    }
    setSubmitting(true);
    setError(undefined);
    try {
      await onCreate(row, label);
      setDraft('');
      setCreating(false);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '新增失败，请重试。');
    } finally {
      setSubmitting(false);
    }
  }

  const menuFooter = creating ? (
    <form className="sales-reconciliation__remark-create" onSubmit={(event) => void submit(event)}>
      <FormField error={error} htmlFor={inputId} label="新项目名称">
        <Input autoFocus id={inputId} maxLength={40} onChange={(event) => setDraft(event.target.value)} value={draft} />
      </FormField>
      <div className="sales-reconciliation__remark-create-actions">
        <Button loading={submitting} loadingLabel="正在添加" type="submit">添加并选中</Button>
        <Button disabled={submitting} onClick={() => { setCreating(false); setDraft(''); setError(undefined); }} type="button" variant="ghost">取消</Button>
      </div>
    </form>
  ) : (
    <Button
      className="sales-reconciliation__remark-create-trigger"
      disabled={loading}
      leadingIcon={<Plus aria-hidden size={16} />}
      onClick={() => { setCreating(true); setError(undefined); }}
      type="button"
      variant="ghost"
    >
      新增对账项目
    </Button>
  );

  return (
    <Select
      ariaLabel={`出库明细 ${identity} 的对账项目`}
      disabled={loading}
      menuFooter={menuFooter}
      onValueChange={(value) => onChange(row, value)}
      options={[
        { value: '', label: '无对账项目' },
        ...options.map((option) => ({ value: option.id, label: option.label }))
      ]}
      value={row.remarkOptionId ?? ''}
    />
  );
}

export function SalesReconciliationPage({ route }: { route?: RouteDefinition }) {
  const canViewAmounts = hasAnyPermission(['quote.field.view']);
  const canEdit = hasAnyPermission(['outbound.import', 'inventory.manage', 'salesData.import']);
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
  const [optionsLoading, setOptionsLoading] = useState(true);
  const [optionsError, setOptionsError] = useState<string | null>(null);
  const pendingLineIdsRef = useRef(new Set<string>());
  const [pendingLineIds, setPendingLineIds] = useState<Set<string>>(() => new Set());
  const [exporting, setExporting] = useState(false);
  const appliedServerFilters = useMemo(() => serverFilters(filters, page), [filters, page]);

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

  const persistRemark = useCallback(async (row: OutboundDashboardLine, optionId: string, rethrow = false) => {
    if (!canEdit || pendingLineIdsRef.current.has(row.id)) {
      if (rethrow) throw new Error('该行正在保存，请稍后重试。');
      return;
    }
    const option = remarkOptions.find((item) => item.id === optionId);
    const previous = {
      remarkOptionId: row.remarkOptionId,
      remarkLabel: row.remarkLabel,
      remarkUpdatedBy: row.remarkUpdatedBy,
      remarkUpdatedAt: row.remarkUpdatedAt
    };
    pendingLineIdsRef.current.add(row.id);
    setPendingLineIds(new Set(pendingLineIdsRef.current));
    replaceLineRemark(row.id, { remarkOptionId: optionId, remarkLabel: option?.label ?? '' });
    try {
      const response = await saveOutboundLineRemark(row.id, optionId);
      replaceLineRemark(row.id, {
        remarkOptionId: response.data.remarkOptionId ?? '',
        remarkLabel: response.data.remarkLabel ?? '',
        remarkUpdatedBy: response.data.remarkUpdatedBy,
        remarkUpdatedAt: response.data.remarkUpdatedAt
      });
    } catch (failure) {
      replaceLineRemark(row.id, previous);
      notifyApiError(failure, '对账项目保存失败，请重试。', { dedupeKey: `sales-reconciliation-remark-${row.id}` });
      if (rethrow) throw new Error('项目未能应用到此行，请重试。', { cause: failure });
    } finally {
      pendingLineIdsRef.current.delete(row.id);
      setPendingLineIds(new Set(pendingLineIdsRef.current));
    }
  }, [canEdit, remarkOptions, replaceLineRemark]);

  const createAndAssignRemark = useCallback(async (row: OutboundDashboardLine, label: string) => {
    let created: OutboundRemarkOption;
    try {
      const response = await createOutboundRemarkOption(label);
      created = response.data;
      setRemarkOptions((current) => [...current.filter((item) => item.id !== created.id), created]
        .sort((left, right) => left.label.localeCompare(right.label, 'zh-Hans-CN')));
    } catch (failure) {
      notifyApiError(failure, '对账项目新增失败，请重试。', { dedupeKey: 'sales-reconciliation-remark-create' });
      throw new Error('新增失败，请检查名称后重试。', { cause: failure });
    }
    try {
      await persistRemark(row, created.id, true);
    } catch (failure) {
      throw new Error('项目已新增，但未能应用到此行，请重新选择。', { cause: failure });
    }
  }, [persistRemark]);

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
    ...(canViewAmounts ? [{ key: 'amountCents', title: '导入金额', width: 136, sensitive: true, render: (row: OutboundDashboardLine) => row.amountCents === undefined ? '—' : <MoneyText value={row.amountCents / 100} /> } as Column<OutboundDashboardLine>] : []),
    { key: 'remarkUpdatedBy', title: '项目更新人', minWidth: 140, render: (row) => row.remarkUpdatedBy || '—' },
    { key: 'remarkUpdatedAt', title: '项目更新时间', width: 172, render: (row) => <DateText format="datetime" value={row.remarkUpdatedAt} /> },
    { key: 'sourceFilename', title: '来源文件', minWidth: 220 },
    ...(canViewAmounts ? [{ key: 'amountStatus', title: '金额状态', width: 132, frozen: 'right', render: (row: OutboundDashboardLine) => <StatusBadge label={amountStatusLabel(row.amountStatus)} size="sm" status={amountStatusSemantic(row.amountStatus)} /> } as Column<OutboundDashboardLine>] : []),
    {
      key: 'remarkLabel',
      title: '对账项目',
      minWidth: 220,
      frozen: 'right',
      render: (row) => (
        <RemarkEditor
          canEdit={canEdit}
          loading={pendingLineIds.has(row.id)}
          onChange={(target, optionId) => void persistRemark(target, optionId)}
          onCreate={createAndAssignRemark}
          options={remarkOptions}
          row={row}
        />
      )
    }
  ], [canEdit, canViewAmounts, createAndAssignRemark, pendingLineIds, persistRemark, remarkOptions, sourceHeaders]);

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

  const notices = optionsError || !canEdit ? (
    <div className="sales-reconciliation__notices">
      <OperationNotification message={optionsError} title="筛选项暂不可用" tone="warning" />
      {!canEdit ? <FeedbackNotice title="只读模式" tone="info">当前账号可以查看{canExport ? '和导出' : ''}对账明细，不能修改对账项目。</FeedbackNotice> : null}
    </div>
  ) : undefined;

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
            description: '按自然月和仓库核对出库行；对账项目用于标记跟进事项，不代表已经完成财务入账。',
            ...(error ? { secondaryActions: [{ key: 'retry', label: '重新加载', onClick: () => setReloadToken((value) => value + 1), variant: 'secondary' as const }] } : {})
          }}
          summary={notices}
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
      </div>
    </AppShell>
  );
}
