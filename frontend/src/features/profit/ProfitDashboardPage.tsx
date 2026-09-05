import { useEffect, useMemo, useRef, useState } from 'react';
import writeExcelFile from 'write-excel-file/browser';
import { ProfitWaterfall } from '@bc';
import { Input,
  AppShell,
  Button,
  ContextNote,
  DataTable,
  DatePicker,
  DetailDrawer,
  EmptyState,
  ErrorState,
  FeedbackNotice,
  KpiCard,
  KpiGroup,
  LoadingState,
  MoneyText,
  type NotificationHandle,
  NoPermissionState,
  PageHeader,
  PercentText,
  Select,
  SectionHeader,
  StatusBadge
} from '@ds';
import type { Column } from '@ds';
import { getRuntimeUser, usePermission } from '@lib/permission';
import {
  addExpenseLedger,
  buildProfitDashboardResource,
  type ChannelContributionRow,
  emptyProfitSummary,
  type ExpenseLedgerRow,
  getProfitDashboardResource,
  type InfluencerProfitRow,
  type ProfitDashboardResource,
  type ProfitSummary,
  type SalesUnitProfitRow
} from '../../api/services/profitDashboard';
import { getApiErrorMessage } from '../../api/errorGuidance';
import { beginAppOperation } from '../../app/feedbackAdapter';
import { futureWritesReadOnlyMessage } from '../../api/services/capabilities';
import { appNavCenters } from '../../app/routes';
import './ProfitDashboardPage.css';

type FilterValue = Record<string, unknown>;

function noop() {
  return undefined;
}

function queryState() {
  return new URLSearchParams(window.location.search).get('state');
}

function ProfitDashboardShell({ children }: { children: React.ReactNode }) {
  return (
    <AppShell
      activeCenter="workbench"
      activePage="profit-dashboard"
      navModel={appNavCenters}
    >
      {children}
    </AppShell>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="profit-dashboard__field">
      <span className="profit-dashboard__field-label">{label}</span>
      <span className="profit-dashboard__field-value">{children}</span>
    </div>
  );
}

type SheetCell = string | number | boolean | Date | null;

function sheetCell(value: unknown): SheetCell {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' || value instanceof Date) {
    return value;
  }
  return JSON.stringify(value);
}

function appendSheetTable<T extends Record<string, unknown>>(
  rows: SheetCell[][],
  title: string,
  columns: Array<{ key: keyof T & string; label: string }>,
  data: T[]
) {
  rows.push([title]);
  rows.push(columns.map((column) => column.label));
  data.forEach((row) => {
    rows.push(columns.map((column) => sheetCell(row[column.key])));
  });
  rows.push([]);
}

async function exportProfitDashboardWorkbook(resource: ProfitDashboardResource) {
  const rows: SheetCell[][] = [
    ['利润看板'],
    ['数据来源', '有效报价、已录费用与最新成本版本；试算，不能用于正式结算'],
    ['统计范围', resource.context?.selectedMonth ?? '全部期间'],
    ['月结状态', resource.context?.monthClose.map(({ month, state }) => `${month} ${({ locked: '已锁账', unlocked: '未锁账', no_close_record: '尚无月结记录', unavailable_by_permission: '不可查看' })[state]}`).join('；') || '当前范围没有月结状态'],
    [],
    ['汇总指标', '值'],
    ['报价试算收入', sheetCell(resource.summary.salesAmount)],
    ['退款', sheetCell(resource.summary.refunds)],
    ['试算收入', sheetCell(resource.summary.netSales)],
    ['产品毛利', sheetCell(resource.summary.productGrossProfit)],
    ['履约后利润', sheetCell(resource.summary.fulfillmentProfit)],
    ['平台贡献利润', sheetCell(resource.summary.channelContributionProfit)],
    ['贡献利润率', sheetCell(resource.summary.contributionMargin)],
    ['费用率', sheetCell(resource.summary.expenseRatio)],
    ['退款率', sheetCell(resource.summary.refundRatio)],
    []
  ];

  appendSheetTable(
    rows,
    '平台贡献利润明细',
    [
      { key: 'channel', label: '平台' },
      { key: 'netSales', label: '报价试算收入' },
      { key: 'productGrossProfit', label: '产品毛利' },
      { key: 'fulfillmentProfit', label: '履约后利润' },
      { key: 'channelContributionProfit', label: '平台贡献利润' },
      { key: 'contributionMargin', label: '贡献利润率' },
      { key: 'settlementMonth', label: '月份' },
      { key: 'status', label: '状态' }
    ],
    resource.channelContribution
  );
  appendSheetTable(
    rows,
    '达人投放贡献',
    [
      { key: 'influencer', label: '达人 / 客户' },
      { key: 'channel', label: '平台' },
      { key: 'campaign', label: '活动' },
      { key: 'netSales', label: '报价试算收入' },
      { key: 'contributionProfit', label: '平台贡献利润' },
      { key: 'contributionMargin', label: '贡献利润率' },
      { key: 'status', label: '状态' }
    ],
    resource.influencers
  );
  appendSheetTable(
    rows,
    '货品贡献',
    [
      { key: 'salesUnitCode', label: '货品编号' },
      { key: 'salesUnitName', label: '货品名称' },
      { key: 'quantity', label: '销量' },
      { key: 'netSales', label: '报价试算收入' },
      { key: 'productGrossProfit', label: '产品毛利' },
      { key: 'fulfillmentProfit', label: '履约后利润' },
      { key: 'contributionProfit', label: '平台贡献利润' },
      { key: 'contributionMargin', label: '贡献利润率' },
      { key: 'status', label: '状态' }
    ],
    resource.salesUnits
  );
  appendSheetTable(
    rows,
    '费用台账',
    [
      { key: 'id', label: '费用编号' },
      { key: 'expenseDate', label: '费用日期' },
      { key: 'category', label: '费用类型' },
      { key: 'source', label: '来源' },
      { key: 'channel', label: '平台' },
      { key: 'amount', label: '金额' },
      { key: 'settlementMonth', label: '归属月份' },
      { key: 'status', label: '状态' },
      { key: 'owner', label: '负责人' }
    ],
    resource.expenseLedger
  );

  await writeExcelFile(rows, {
    sheet: '利润看板',
    columns: Array.from({ length: 10 }, () => ({ width: 20 }))
  }).toFile(`profit_dashboard_${new Date().toISOString().slice(0, 10)}.xlsx`);
}

function ExpenseWritePanel({ canEdit, onSaved }: { canEdit: boolean; onSaved: () => void }) {
  const [validationMessage, setValidationMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState(() => {
    const now = new Date();
    const currentDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    return {
      expenseDate: currentDate,
      category: '投放费用',
      amount: '',
      settlementMonth: currentDate.slice(0, 7),
      source: '手工录入',
      owner: getRuntimeUser()?.name ?? ''
    };
  });

  function updateField(key: keyof typeof form, value: string) {
    setForm((valueMap) => ({ ...valueMap, [key]: value }));
  }

  function parseExpenseAmount(value: string) {
    const normalized = value.trim();
    if (!normalized) {
      return null;
    }
    const parsed = Number(normalized);
    return Number.isFinite(parsed) ? parsed : null;
  }

  async function saveExpense() {
    const amount = parseExpenseAmount(form.amount);
    if (amount === null) {
      setValidationMessage('费用金额必须是有效数字，空字段不会按 0 保存。');
      return;
    }
    setValidationMessage(null);
    setSaving(true);
    const operation = beginAppOperation('正在写入费用台账…', {
      dedupeKey: 'profit-dashboard.expense-save',
      title: '新增费用记录'
    });
    try {
      await addExpenseLedger({ ...form, amount });
      operation.update({
        durationMs: 3600,
        message: '费用记录已保存，状态为待复核。',
        tone: 'success'
      });
      onSaved();
    } catch (error) {
      operation.update({
        durationMs: null,
        message: getApiErrorMessage(error, '费用记录保存失败，请稍后重试。'),
        tone: 'error'
      });
    } finally {
      setSaving(false);
    }
  }

  if (!canEdit) {
    return null;
  }

  return (
    <div className="profit-dashboard__write">
      <div className="profit-dashboard__write-grid">
        <label className="profit-dashboard__write-field">
          <span>费用日期</span>
          <DatePicker ariaLabel="费用日期" onValueChange={(value) => updateField('expenseDate', value)} value={form.expenseDate} />
        </label>
        <label className="profit-dashboard__write-field">
          <span>费用类型</span>
          <Select
            ariaLabel="费用类型"
            onValueChange={(nextValue) => updateField('category', nextValue)}
            options={[
              { label: '平台服务费', value: '平台服务费' },
              { label: '达人合作费用', value: '达人合作费用' },
              { label: '投放费用', value: '投放费用' },
              { label: '销售提成', value: '销售提成' },
              { label: '其他费用', value: '其他费用' }
            ]}
            value={form.category}
          />
        </label>
        <label className="profit-dashboard__write-field">
          <span>金额</span>
          <Input value={form.amount} onChange={(event) => updateField('amount', event.target.value)} />
        </label>
        <label className="profit-dashboard__write-field">
          <span>归属月份</span>
          <DatePicker ariaLabel="归属月份" mode="month" onValueChange={(value) => updateField('settlementMonth', value)} value={form.settlementMonth} />
        </label>
        <label className="profit-dashboard__write-field">
          <span>来源</span>
          <Input value={form.source} onChange={(event) => updateField('source', event.target.value)} />
        </label>
      </div>
      <div className="profit-dashboard__inline">
        <Button loading={saving} loadingLabel="正在保存" onClick={() => void saveExpense()} variant="primary">
          新增费用记录
        </Button>
        {validationMessage ? <FeedbackNotice tone="warning">{validationMessage}</FeedbackNotice> : null}
      </div>
    </div>
  );
}

function matchesFilters(row: ChannelContributionRow, filters: FilterValue) {
  const keyword = String(filters.keyword ?? '').trim().toLowerCase();
  if (keyword) {
    const haystack = [row.id, row.channel, row.channelLabel, row.shop, row.owner, row.status].join(' ').toLowerCase();
    if (!haystack.includes(keyword)) {
      return false;
    }
  }
  if (filters.channel && row.channel !== filters.channel) {
    return false;
  }
  if (filters.status && row.status !== filters.status) {
    return false;
  }
  return true;
}

function ProfitDashboardStatePage({ state }: { state: string | null }) {
  if (state === 'loading') {
    return (
      <ProfitDashboardShell>
        <div className="profit-dashboard">
          <span className="ds-chip">利润看板加载中</span>
          <LoadingState label="正在加载利润看板" skeleton={{ rows: 2, variant: 'detail' }} />
          <LoadingState className="profit-dashboard__kpis" label="正在加载利润指标" skeleton={{ rows: 8, variant: 'kpi' }} />
          <LoadingState label="正在加载利润明细" skeleton={{ rows: 8, variant: 'table' }} />
        </div>
      </ProfitDashboardShell>
    );
  }

  if (state === 'error') {
    return (
      <ProfitDashboardShell>
        <ErrorState description="利润看板数据加载失败" errorCode="PROFIT_DASHBOARD_500" onRetry={noop} />
      </ProfitDashboardShell>
    );
  }

  if (state === 'empty') {
    return (
      <ProfitDashboardShell>
        <EmptyState title="暂无利润看板数据" />
      </ProfitDashboardShell>
    );
  }

  if (state === 'no-permission') {
    return (
      <ProfitDashboardShell>
        <NoPermissionState description="当前角色不能进入利润看板" requiredPermission="profit.view" />
      </ProfitDashboardShell>
    );
  }

  return null;
}

function SummaryKpis({ canViewSensitive, summary }: { canViewSensitive: boolean; summary: ProfitSummary }) {
  const visibleValue = (value: number | null) => (canViewSensitive ? value : 0);
  return (
    <KpiGroup variant="compact" secondary={<>
      <span>试算贡献率 <PercentText sensitive={!canViewSensitive} value={visibleValue(summary.contributionMargin)} /></span>
      <span>已录费用占比 <PercentText sensitive={!canViewSensitive} value={visibleValue(summary.expenseRatio)} /></span>
      <span>退款口径未完整纳入</span>
    </>}>
      <KpiCard format="money" sensitive={!canViewSensitive} title="报价试算收入" value={visibleValue(summary.salesAmount)} />
      <KpiCard format="money" sensitive={!canViewSensitive} title="产品毛利试算" value={visibleValue(summary.productGrossProfit)} />
      <KpiCard format="money" sensitive={!canViewSensitive} title="履约后利润试算" value={visibleValue(summary.fulfillmentProfit)} />
      <KpiCard format="money" sensitive={!canViewSensitive} title="平台贡献试算" value={visibleValue(summary.channelContributionProfit)} />
    </KpiGroup>
  );
}

function ChannelContributionTable({
  rows,
  allRows,
  canViewSensitive,
  filters,
  onFilterChange,
  onOpen
}: {
  rows: ChannelContributionRow[];
  allRows: ChannelContributionRow[];
  canViewSensitive: boolean;
  filters: Record<string, unknown>;
  onFilterChange: (value: Record<string, unknown>) => void;
  onOpen: (row: ChannelContributionRow) => void;
}) {
  const channelOptions = Array.from(new Map(allRows.map((row) => [row.channel, row.channelLabel || row.channel])).entries()).map(
    ([value, label]) => ({ label, value })
  );
  const statusOptions = Array.from(new Set(allRows.map((row) => row.status).filter(Boolean))).map((status) => ({ label: status, value: status }));
  const columns: Column<ChannelContributionRow>[] = [
    { key: 'channelLabel', title: '平台', width: 112 },
    { key: 'netSales', sensitive: !canViewSensitive, title: '报价试算收入', type: 'money', width: 124 },
    { key: 'productGrossProfit', sensitive: !canViewSensitive, title: '产品毛利', type: 'money', width: 132 },
    { key: 'fulfillmentProfit', sensitive: !canViewSensitive, title: '履约后利润', type: 'money', width: 148 },
    { key: 'platformCommission', sensitive: !canViewSensitive, title: '平台服务费', type: 'money', width: 160 },
    { key: 'influencerCommission', sensitive: !canViewSensitive, title: '达人合作费用', type: 'money', width: 168 },
    { key: 'adSpend', sensitive: !canViewSensitive, title: '投放费用', type: 'money', width: 116 },
    { key: 'channelContributionProfit', sensitive: !canViewSensitive, title: '平台贡献利润', type: 'money', width: 156 },
    { key: 'contributionMargin', sensitive: !canViewSensitive, title: '贡献利润率', type: 'percent', width: 104 },
    { key: 'settlementMonth', title: '月份', width: 104 },
    { key: 'status', title: '状态', type: 'status', width: 112 }
  ];

  return (
    <DataTable
      columns={columns}
      density="compact"
      emptyState={{ title: '暂无平台贡献利润', description: '调整筛选条件后可查看其他平台。' }}
      filters={[
        {
          key: 'channel',
          label: '平台',
          type: 'select',
          options: channelOptions
        },
        {
          key: 'status',
          label: '状态',
          type: 'select',
          options: statusOptions
        }
      ]}
      filterValue={filters}
      manualFiltering
      onFilterChange={onFilterChange}
      onRowClick={onOpen}
      preferenceKey="profit-dashboard.channel-contribution"
      quickSearch
      rowKey="id"
      rowStatus={(row) => (row.status === '待复核' ? 'warning' : row.status === '已锁账' ? 'locked' : 'active')}
      rows={rows}
      toolbar={{ columnToggle: true, densityToggle: true, export: { scope: 'profit_channel_contribution', permission: 'export.excel' } }}
    />
  );
}

function InfluencerTable({ rows, canViewSensitive }: { rows: InfluencerProfitRow[]; canViewSensitive: boolean }) {
  const columns: Column<InfluencerProfitRow>[] = [
    { key: 'influencer', title: '达人 / 客户', width: 160 },
    { key: 'channel', title: '平台', width: 96 },
    { key: 'campaign', title: '活动', width: 128 },
    { key: 'netSales', sensitive: !canViewSensitive, title: '报价试算收入', type: 'money', width: 124 },
    { key: 'influencerCommission', sensitive: !canViewSensitive, title: '达人合作费用', type: 'money', width: 168 },
    { key: 'adSpend', sensitive: !canViewSensitive, title: '投放费用', type: 'money', width: 116 },
    { key: 'contributionProfit', sensitive: !canViewSensitive, title: '平台贡献利润', type: 'money', width: 156 },
    { key: 'contributionMargin', sensitive: !canViewSensitive, title: '贡献利润率', type: 'percent', width: 104 },
    { key: 'status', title: '状态', type: 'status', width: 112 }
  ];

  return <DataTable columns={columns} density="compact" preferenceKey="profit-dashboard.influencers" rowKey="id" rowStatus={(row) => (row.status === '待复核' ? 'warning' : 'locked')} rows={rows} />;
}

function SalesUnitTable({ rows, canViewSensitive }: { rows: SalesUnitProfitRow[]; canViewSensitive: boolean }) {
  const columns: Column<SalesUnitProfitRow>[] = [
    { key: 'salesUnitCode', title: '货品编号', width: 112 },
    { key: 'salesUnitName', title: '货品名称', width: 220 },
    { key: 'quantity', title: '销量', type: 'quantity', width: 104 },
    { key: 'netSales', sensitive: !canViewSensitive, title: '报价试算收入', type: 'money', width: 124 },
    { key: 'productGrossProfit', sensitive: !canViewSensitive, title: '产品毛利', type: 'money', width: 132 },
    { key: 'fulfillmentProfit', sensitive: !canViewSensitive, title: '履约后利润', type: 'money', width: 148 },
    { key: 'contributionProfit', sensitive: !canViewSensitive, title: '平台贡献利润', type: 'money', width: 156 },
    { key: 'contributionMargin', sensitive: !canViewSensitive, title: '贡献利润率', type: 'percent', width: 104 },
    { key: 'status', title: '状态', type: 'status', width: 112 }
  ];

  return <DataTable columns={columns} density="compact" preferenceKey="profit-dashboard.sales-units" rowKey="id" rowStatus={() => 'active'} rows={rows} />;
}

function ExpenseLedgerTable({ rows, canViewSensitive }: { rows: ExpenseLedgerRow[]; canViewSensitive: boolean }) {
  const columns: Column<ExpenseLedgerRow>[] = [
    { key: 'id', title: '费用编号', width: 148 },
    { key: 'expenseDate', title: '费用日期', type: 'date', width: 116 },
    { key: 'category', title: '费用类型', width: 180 },
    { key: 'source', title: '来源', width: 132 },
    { key: 'channel', title: '平台', width: 96 },
    { key: 'amount', sensitive: !canViewSensitive, title: '金额', type: 'money', width: 124 },
    { key: 'settlementMonth', title: '归属月份', width: 112 },
    { key: 'status', title: '状态', type: 'status', width: 112 },
    { key: 'owner', title: '负责人', width: 148 }
  ];

  return <DataTable columns={columns} density="compact" preferenceKey="profit-dashboard.expense-ledger" rowKey="id" rowStatus={(row) => (row.status === '待复核' ? 'warning' : row.locked ? 'locked' : 'active')} rows={rows} />;
}

function ChannelContributionDrawer({
  row,
  canViewSensitive,
  onClose
}: {
  row: ChannelContributionRow | null;
  canViewSensitive: boolean;
  onClose: () => void;
}) {
  return (
    <DetailDrawer open={Boolean(row)} status={row?.status} subtitle={row?.shop} title="平台贡献明细" width="lg" onClose={onClose}>
      {row ? (
        <div className="profit-dashboard__drawer-grid">
          <div className="profit-dashboard__grid">
            <Field label="平台">{row.channel}</Field>
            <Field label="负责人">{row.owner}</Field>
            <Field label="归属月份">{row.settlementMonth}</Field>
            <Field label="状态">
              <StatusBadge status={row.status} size="sm" />
            </Field>
          </div>
          <div className="profit-dashboard__grid">
            <Field label="报价试算收入">
              <MoneyText sensitive={!canViewSensitive} value={row.netSales} />
            </Field>
            <Field label="产品毛利">
              <MoneyText sensitive={!canViewSensitive} value={row.productGrossProfit} />
            </Field>
            <Field label="快递成本">
              <MoneyText sensitive={!canViewSensitive} value={row.expressCost} />
            </Field>
            <Field label="履约后利润">
              <MoneyText sensitive={!canViewSensitive} value={row.fulfillmentProfit} />
            </Field>
            <Field label="平台服务费">
              <MoneyText sensitive={!canViewSensitive} value={row.platformCommission} />
            </Field>
            <Field label="达人合作费用">
              <MoneyText sensitive={!canViewSensitive} value={row.influencerCommission} />
            </Field>
            <Field label="投放费用">
              <MoneyText sensitive={!canViewSensitive} value={row.adSpend} />
            </Field>
            <Field label="销售提成">
              <MoneyText sensitive={!canViewSensitive} value={row.salesCommission} />
            </Field>
            <Field label="其他平台费用">
              <MoneyText sensitive={!canViewSensitive} value={row.otherChannelExpenses} />
            </Field>
            <Field label="平台贡献利润">
              <MoneyText colored sensitive={!canViewSensitive} value={row.channelContributionProfit} />
            </Field>
            <Field label="贡献利润率">
              <PercentText sensitive={!canViewSensitive} value={row.contributionMargin} />
            </Field>
          </div>
        </div>
      ) : null}
    </DetailDrawer>
  );
}

export function ProfitDashboardPage({ futureWriteApis = false }: { futureWriteApis?: boolean }) {
  const state = queryState();
  const statePage = ProfitDashboardStatePage({ state });
  const canViewPage = usePermission('profit.view');
  const canViewSensitive = usePermission('profit.field.view') && state !== 'masked';
  const canEditExpense = usePermission('profit.expense.edit');
  const canExport = usePermission('export.excel');
  const [filters, setFilters] = useState<FilterValue>({});
  const [reportingScope, setReportingScope] = useState(() => {
    const month = new URLSearchParams(window.location.search).get('month') ?? '';
    return /^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? month : '';
  });
  const [selectedChannel, setSelectedChannel] = useState<ChannelContributionRow | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const refreshFeedbackRef = useRef<NotificationHandle | null>(null);
  const [resource, setResource] = useState<{ data: ProfitDashboardResource; loading: boolean; error: string | null }>(() => ({
    data: buildProfitDashboardResource(emptyProfitSummary, [], [], [], []),
    loading: true,
    error: null
  }));
  const profitData = resource.data;

  useEffect(() => {
    if (!canViewPage) return;
    let active = true;
    const requestFeedback = refreshFeedbackRef.current;
    setResource((value) => ({ ...value, loading: true, error: null }));
    getProfitDashboardResource(reportingScope || undefined)
      .then((response) => {
        if (!active) {
          return;
        }
        setResource({
          data: response.data,
          loading: false,
          error: null
        });
        requestFeedback?.update({
          durationMs: 2800,
          message: '利润看板已刷新。',
          tone: 'success'
        });
        if (refreshFeedbackRef.current === requestFeedback) {
          refreshFeedbackRef.current = null;
        }
      })
      .catch((error: unknown) => {
        if (!active) {
          return;
        }
        setResource({
          data: buildProfitDashboardResource(emptyProfitSummary, [], [], [], []),
          loading: false,
          error: getApiErrorMessage(error, '利润数据暂时无法加载，请稍后重试。')
        });
        requestFeedback?.update({
          durationMs: null,
          message: getApiErrorMessage(error, '利润看板刷新失败，请稍后重试。'),
          tone: 'error'
        });
        if (refreshFeedbackRef.current === requestFeedback) {
          refreshFeedbackRef.current = null;
        }
      });

    return () => {
      active = false;
      if (requestFeedback && refreshFeedbackRef.current === requestFeedback) {
        requestFeedback.dismiss();
        refreshFeedbackRef.current = null;
      }
    };
  }, [reloadToken, reportingScope, canViewPage]);

  const filteredChannels = useMemo(
    () => profitData.channelContribution.filter((row) => matchesFilters(row, filters)),
    [filters, profitData.channelContribution]
  );
  const reportingMonth = profitData.context?.selectedMonth ?? '全部期间';
  const monthStateLabels = { locked: '已锁账', unlocked: '未锁账', no_close_record: '尚无月结记录', unavailable_by_permission: '月结状态不可查看' };
  const missingInputLabels: Record<string, string> = { refunds: '退款', fee_coverage: '费用覆盖确认', product_cost: '产品成本', express_cost: '快递成本', settlement_month: '归属月份', quote_amount: '报价金额', expense_amount: '费用金额', attribution_amount: '归因金额' };

  function changeReportingScope(month: string) {
    setReportingScope(month);
    const url = new URL(window.location.href);
    if (month) url.searchParams.set('month', month);
    else url.searchParams.delete('month');
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
  }

  function refreshProfitDashboard() {
    if (resource.loading || refreshFeedbackRef.current) {
      return;
    }
    refreshFeedbackRef.current = beginAppOperation('正在刷新利润看板…', {
      dedupeKey: 'profit-dashboard.refresh',
      title: '刷新数据'
    });
    setReloadToken((value) => value + 1);
  }

  if (statePage) {
    return statePage;
  }

  if (!canViewPage) {
    return (
      <ProfitDashboardShell>
        <NoPermissionState description="当前角色不能进入利润看板" requiredPermission="profit.view" />
      </ProfitDashboardShell>
    );
  }

  if (resource.loading) {
    return (
      <ProfitDashboardShell>
        <div className="profit-dashboard">
          <span className="ds-chip">利润看板加载中</span>
          <LoadingState label="正在加载利润看板" skeleton={{ rows: 2, variant: 'detail' }} />
          <LoadingState className="profit-dashboard__kpis" label="正在加载利润指标" skeleton={{ rows: 8, variant: 'kpi' }} />
          <LoadingState label="正在加载利润明细" skeleton={{ rows: 8, variant: 'table' }} />
        </div>
      </ProfitDashboardShell>
    );
  }

  if (resource.error) {
    return (
      <ProfitDashboardShell>
        <ErrorState description={resource.error} errorCode="PROFIT_DASHBOARD_API_ERROR" onRetry={() => setReloadToken((value) => value + 1)} />
      </ProfitDashboardShell>
    );
  }

  return (
    <ProfitDashboardShell>
      <div className="profit-dashboard">
        <PageHeader
          locked={Boolean(profitData.monthClose?.locked)}
          primaryAction={canExport ? { key: 'export', label: '导出数据', onClick: () => void exportProfitDashboardWorkbook(profitData) } : undefined}
          secondaryActions={[{
            key: 'refresh',
            label: '刷新数据',
            loading: resource.loading,
            loadingLabel: '正在刷新',
            onClick: refreshProfitDashboard
          }]}
          title="成本与利润"
        />

        <div className="profit-dashboard__inline">
          <DatePicker ariaLabel="利润统计月份" mode="month" value={reportingScope} onValueChange={changeReportingScope} placeholder="全部期间" />
          {reportingScope ? <Button variant="ghost" onClick={() => changeReportingScope('')}>全部期间</Button> : null}
          <span className="profit-dashboard__subtle">按归属月份 · {reportingMonth}</span>
        </div>

        <ContextNote title="报价与费用试算" tone="caution">
          有效报价、已录费用与读取时最新成本版本；按平台汇总，费用尚未分配到店铺。历史月份也使用读取时最新成本，退款口径尚未完整纳入，不能用于正式结算。
          {profitData.context?.completeness === 'no_data' ? ' 当前范围暂无试算来源。' : null}
          {profitData.context?.missingInputs.length ? ` 待补齐：${profitData.context.missingInputs.map((key) => missingInputLabels[key] ?? '数据依据').join('、')}。` : null}
          {!futureWriteApis ? ` ${futureWritesReadOnlyMessage}` : null}
        </ContextNote>
        {profitData.context?.monthClose.length ? <div className="profit-dashboard__inline" aria-label="统计期间月结状态">
          {profitData.context.monthClose.map(({ month, state: closeState }) => <span key={month}>{month} · {monthStateLabels[closeState]}</span>)}
        </div> : null}

        <SummaryKpis canViewSensitive={canViewSensitive} summary={profitData.summary} />

        <section className="profit-dashboard__panel">
          <SectionHeader description="完整的退款、成本和费用依据就绪后，才展示可核对的利润拆解。" title="利润拆解" />
          {profitData.waterfall.length > 0 ? (
            <ProfitWaterfall sensitive={!canViewSensitive} steps={profitData.waterfall} />
          ) : (
            <EmptyState description="当前数据不完整或部分金额不可见，暂时无法生成利润拆解。" title="利润拆解暂不可用" />
          )}
        </section>

        <section className="profit-dashboard__panel">
          <SectionHeader
            action={
              reportingMonth ? <span className="ds-value ds-value--muted">数据月份：{reportingMonth}</span> : undefined
            }
            description="平台贡献利润不是法定净利润；费用来自费用台账和调整记录。"
            title="平台贡献利润明细"
          />
          <ChannelContributionTable allRows={profitData.channelContribution} canViewSensitive={canViewSensitive} filters={filters} rows={filteredChannels} onFilterChange={setFilters} onOpen={setSelectedChannel} />
        </section>

        <section className="profit-dashboard__panel">
          <SectionHeader description="按费用占比对平台试算收入与投放费用作演示分摊；不是可核验的达人销售或实际归因。" title="达人投放贡献" />
          <InfluencerTable canViewSensitive={canViewSensitive} rows={profitData.influencers} />
        </section>

        <section className="profit-dashboard__panel">
          <SectionHeader title="货品贡献" />
          <SalesUnitTable canViewSensitive={canViewSensitive} rows={profitData.salesUnits} />
        </section>

        <section className="profit-dashboard__panel">
          <SectionHeader description="统一查看已录入费用；后续接入的第三方账单也会合并到这里。" title="费用台账" />
          <ExpenseWritePanel canEdit={canEditExpense && futureWriteApis} onSaved={() => setReloadToken((value) => value + 1)} />
          <ExpenseLedgerTable canViewSensitive={canViewSensitive} rows={profitData.expenseLedger} />
        </section>

        <ChannelContributionDrawer canViewSensitive={canViewSensitive} row={selectedChannel} onClose={() => setSelectedChannel(null)} />
      </div>
    </ProfitDashboardShell>
  );
}
