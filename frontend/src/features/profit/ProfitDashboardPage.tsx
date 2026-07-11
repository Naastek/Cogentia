import { useEffect, useMemo, useState } from 'react';
import writeExcelFile from 'write-excel-file/browser';
import { ProfitWaterfall } from '@bc';
import {
  AppShell,
  DataTable,
  DatePicker,
  DetailDrawer,
  EmptyState,
  ErrorState,
  InfoTooltip,
  KpiCard,
  LoadingSkeleton,
  MoneyText,
  NoPermissionState,
  PageHeader,
  PercentText,
  Select,
  StatusBadge
} from '@ds';
import type { Column } from '@ds/components';
import { getRuntimeUser, usePermission } from '@lib/permission';
import {
  addExpenseLedger,
  buildProfitDashboardResource,
  type ChannelContributionRow,
  emptyProfitSummary,
  type ExpenseLedgerRow,
  getProfitDashboardSummary,
  type InfluencerProfitRow,
  listChannelContribution,
  listExpenseLedger,
  listInfluencerProfitability,
  listSalesUnitProfitability,
  type ProfitDashboardResource,
  type ProfitSummary,
  type SalesUnitProfitRow
} from '../../api/services/profitDashboard';
import { getApiErrorMessage } from '../../api/errorGuidance';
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

function SectionHeader({ title, description, action }: { title: string; description?: string; action?: React.ReactNode }) {
  return (
    <div className="profit-dashboard__section-header">
      <div className="profit-dashboard__section-title">
        <div className="ds-heading-with-help">
          <h2>{title}</h2>
          {description ? <InfoTooltip content={description} label={`${title}说明`} /> : null}
        </div>
      </div>
      {action}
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
    ['月结月份', resource.monthClose?.month ?? '尚未接入'],
    ['月结状态', resource.monthClose?.status ?? '尚未接入'],
    [],
    ['汇总指标', '值'],
    ['销售总额', sheetCell(resource.summary.salesAmount)],
    ['退款', sheetCell(resource.summary.refunds)],
    ['净销售额', sheetCell(resource.summary.netSales)],
    ['产品毛利', sheetCell(resource.summary.productGrossProfit)],
    ['履约后利润', sheetCell(resource.summary.fulfillmentProfit)],
    ['渠道贡献利润', sheetCell(resource.summary.channelContributionProfit)],
    ['贡献利润率', sheetCell(resource.summary.contributionMargin)],
    ['费用率', sheetCell(resource.summary.expenseRatio)],
    ['退款率', sheetCell(resource.summary.refundRatio)],
    []
  ];

  appendSheetTable(
    rows,
    '渠道贡献利润明细',
    [
      { key: 'channel', label: '渠道' },
      { key: 'shop', label: '店铺 / 直播间' },
      { key: 'netSales', label: '净销售额' },
      { key: 'productGrossProfit', label: '产品毛利' },
      { key: 'fulfillmentProfit', label: '履约后利润' },
      { key: 'channelContributionProfit', label: '渠道贡献利润' },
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
      { key: 'channel', label: '渠道' },
      { key: 'campaign', label: '活动' },
      { key: 'netSales', label: '净销售额' },
      { key: 'contributionProfit', label: '渠道贡献利润' },
      { key: 'contributionMargin', label: '贡献利润率' },
      { key: 'status', label: '状态' }
    ],
    resource.influencers
  );
  appendSheetTable(
    rows,
    'SKU 贡献',
    [
      { key: 'salesUnitCode', label: 'SKU 编码' },
      { key: 'salesUnitName', label: 'SKU 名称' },
      { key: 'quantity', label: '销量' },
      { key: 'netSales', label: '净销售额' },
      { key: 'productGrossProfit', label: '产品毛利' },
      { key: 'fulfillmentProfit', label: '履约后利润' },
      { key: 'contributionProfit', label: '渠道贡献利润' },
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
      { key: 'channel', label: '渠道' },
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
  const [message, setMessage] = useState<string | null>(null);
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
      setMessage('费用金额必须是有效数字，空字段不会按 0 保存。');
      return;
    }
    setMessage('正在写入费用台账...');
    try {
      await addExpenseLedger({ ...form, amount });
      setMessage('费用记录已保存，状态为待复核。');
      onSaved();
    } catch (error) {
      setMessage(getApiErrorMessage(error, '费用记录保存失败，请稍后重试。'));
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
          <input className="ds-input" value={form.amount} onChange={(event) => updateField('amount', event.target.value)} />
        </label>
        <label className="profit-dashboard__write-field">
          <span>归属月份</span>
          <DatePicker ariaLabel="归属月份" mode="month" onValueChange={(value) => updateField('settlementMonth', value)} value={form.settlementMonth} />
        </label>
        <label className="profit-dashboard__write-field">
          <span>来源</span>
          <input className="ds-input" value={form.source} onChange={(event) => updateField('source', event.target.value)} />
        </label>
      </div>
      <div className="profit-dashboard__inline">
        <button className="ds-button ds-button--primary" onClick={saveExpense} type="button">
          新增费用记录
        </button>
        {message ? <span className="ds-value ds-value--muted">{message}</span> : null}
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
          <LoadingSkeleton rows={2} variant="detail" />
          <div className="profit-dashboard__kpis">
            <LoadingSkeleton rows={8} variant="kpi" />
          </div>
          <LoadingSkeleton rows={8} variant="table" />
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
        <EmptyState description="当前筛选下没有利润和费用归因记录。" title="暂无利润看板数据" />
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
    <div className="profit-dashboard__kpis">
      <KpiCard format="money" sensitive={!canViewSensitive} title="销售总额" value={visibleValue(summary.salesAmount)} />
      <KpiCard format="money" sensitive={!canViewSensitive} title="净销售额" value={visibleValue(summary.netSales)} />
      <KpiCard format="money" sensitive={!canViewSensitive} title="产品毛利" value={visibleValue(summary.productGrossProfit)} />
      <KpiCard format="money" sensitive={!canViewSensitive} title="履约后利润" value={visibleValue(summary.fulfillmentProfit)} />
      <KpiCard format="money" sensitive={!canViewSensitive} title="渠道贡献利润" value={visibleValue(summary.channelContributionProfit)} />
      <KpiCard format="percent" sensitive={!canViewSensitive} title="贡献利润率" value={visibleValue(summary.contributionMargin)} />
      <KpiCard format="percent" sensitive={!canViewSensitive} title="费用率" value={visibleValue(summary.expenseRatio)} />
      <KpiCard format="percent" sensitive={!canViewSensitive} title="退款率" value={visibleValue(summary.refundRatio)} />
    </div>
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
    { key: 'channelLabel', title: '渠道', width: 112 },
    { key: 'shop', title: '店铺 / 直播间', width: 160 },
    { key: 'netSales', sensitive: !canViewSensitive, title: '净销售额', type: 'money', width: 124 },
    { key: 'productGrossProfit', sensitive: !canViewSensitive, title: '产品毛利', type: 'money', width: 132 },
    { key: 'fulfillmentProfit', sensitive: !canViewSensitive, title: '履约后利润', type: 'money', width: 148 },
    { key: 'platformCommission', sensitive: !canViewSensitive, title: '平台服务费', type: 'money', width: 160 },
    { key: 'influencerCommission', sensitive: !canViewSensitive, title: '达人合作费用', type: 'money', width: 168 },
    { key: 'adSpend', sensitive: !canViewSensitive, title: '投放费用', type: 'money', width: 116 },
    { key: 'channelContributionProfit', sensitive: !canViewSensitive, title: '渠道贡献利润', type: 'money', width: 156 },
    { key: 'contributionMargin', sensitive: !canViewSensitive, title: '贡献利润率', type: 'percent', width: 104 },
    { key: 'settlementMonth', title: '月份', width: 104 },
    { key: 'status', title: '状态', type: 'status', width: 112 }
  ];

  return (
    <DataTable
      columns={columns}
      density="compact"
      emptyState={{ title: '暂无渠道贡献利润', description: '调整筛选条件后可查看其他渠道。' }}
      filters={[
        {
          key: 'channel',
          label: '渠道',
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
    { key: 'channel', title: '渠道', width: 96 },
    { key: 'campaign', title: '活动', width: 128 },
    { key: 'netSales', sensitive: !canViewSensitive, title: '净销售额', type: 'money', width: 124 },
    { key: 'influencerCommission', sensitive: !canViewSensitive, title: '达人合作费用', type: 'money', width: 168 },
    { key: 'adSpend', sensitive: !canViewSensitive, title: '投放费用', type: 'money', width: 116 },
    { key: 'contributionProfit', sensitive: !canViewSensitive, title: '渠道贡献利润', type: 'money', width: 156 },
    { key: 'contributionMargin', sensitive: !canViewSensitive, title: '贡献利润率', type: 'percent', width: 104 },
    { key: 'status', title: '状态', type: 'status', width: 112 }
  ];

  return <DataTable columns={columns} density="compact" preferenceKey="profit-dashboard.influencers" rowKey="id" rowStatus={(row) => (row.status === '待复核' ? 'warning' : 'locked')} rows={rows} />;
}

function SalesUnitTable({ rows, canViewSensitive }: { rows: SalesUnitProfitRow[]; canViewSensitive: boolean }) {
  const columns: Column<SalesUnitProfitRow>[] = [
    { key: 'salesUnitCode', title: 'SKU 编码', width: 112 },
    { key: 'salesUnitName', title: 'SKU 名称', width: 220 },
    { key: 'quantity', title: '销量', type: 'quantity', width: 104 },
    { key: 'netSales', sensitive: !canViewSensitive, title: '净销售额', type: 'money', width: 124 },
    { key: 'productGrossProfit', sensitive: !canViewSensitive, title: '产品毛利', type: 'money', width: 132 },
    { key: 'fulfillmentProfit', sensitive: !canViewSensitive, title: '履约后利润', type: 'money', width: 148 },
    { key: 'contributionProfit', sensitive: !canViewSensitive, title: '渠道贡献利润', type: 'money', width: 156 },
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
    { key: 'channel', title: '渠道', width: 96 },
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
    <DetailDrawer open={Boolean(row)} status={row?.status} subtitle={row?.shop} title="渠道贡献明细" width="lg" onClose={onClose}>
      {row ? (
        <div className="profit-dashboard__drawer-grid">
          <div className="profit-dashboard__grid">
            <Field label="渠道">{row.channel}</Field>
            <Field label="负责人">{row.owner}</Field>
            <Field label="归属月份">{row.settlementMonth}</Field>
            <Field label="状态">
              <StatusBadge status={row.status} size="sm" />
            </Field>
          </div>
          <div className="profit-dashboard__grid">
            <Field label="净销售额">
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
            <Field label="其他渠道费用">
              <MoneyText sensitive={!canViewSensitive} value={row.otherChannelExpenses} />
            </Field>
            <Field label="渠道贡献利润">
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
  const [selectedChannel, setSelectedChannel] = useState<ChannelContributionRow | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [resource, setResource] = useState<{ data: ProfitDashboardResource; loading: boolean; error: string | null }>(() => ({
    data: buildProfitDashboardResource(emptyProfitSummary, [], [], [], []),
    loading: true,
    error: null
  }));
  const profitData = resource.data;

  useEffect(() => {
    let active = true;
    setResource((value) => ({ ...value, loading: true, error: null }));
    Promise.all([getProfitDashboardSummary(), listChannelContribution(), listInfluencerProfitability(), listSalesUnitProfitability(), listExpenseLedger()])
      .then(([summaryResponse, channelResponse, influencerResponse, salesUnitResponse, expenseResponse]) => {
        if (!active) {
          return;
        }
        setResource({
          data: buildProfitDashboardResource(summaryResponse.data, channelResponse.data, influencerResponse.data, salesUnitResponse.data, expenseResponse.data),
          loading: false,
          error: null
        });
      })
      .catch((error: unknown) => {
        if (!active) {
          return;
        }
        setResource({
          data: buildProfitDashboardResource(emptyProfitSummary, [], [], [], []),
          loading: false,
          error: error instanceof Error ? error.message : '利润看板接口请求失败'
        });
      });

    return () => {
      active = false;
    };
  }, [reloadToken]);

  const filteredChannels = useMemo(
    () => profitData.channelContribution.filter((row) => matchesFilters(row, filters)),
    [filters, profitData.channelContribution]
  );
  const reportingMonth = profitData.expenseLedger[0]?.settlementMonth ?? profitData.channelContribution[0]?.settlementMonth;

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
          <LoadingSkeleton rows={2} variant="detail" />
          <div className="profit-dashboard__kpis">
            <LoadingSkeleton rows={8} variant="kpi" />
          </div>
          <LoadingSkeleton rows={8} variant="table" />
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
          description="经营口径数据来自后端接口；老板视角的销售和产品运转先在工作台查看。"
          locked={Boolean(profitData.monthClose?.locked)}
          primaryAction={canExport ? { key: 'export', label: '导出数据', onClick: () => void exportProfitDashboardWorkbook(profitData) } : undefined}
          secondaryActions={[{ key: 'refresh', label: '刷新数据', onClick: () => setReloadToken((value) => value + 1) }]}
          title="成本与利润"
        />

        {profitData.monthClose ? (
          <div className="profit-dashboard__lock">
            <StatusBadge status={profitData.monthClose.status} size="sm" />
            <span>{profitData.monthClose.reason}</span>
          </div>
        ) : (
          <div className="profit-dashboard__lock" role="status">
            <StatusBadge label="未接入" status="停用" size="sm" />
            <span>利润看板尚未接入真实月结状态；写入是否允许由后端接口校验。</span>
          </div>
        )}

        <div className="profit-dashboard__lock" role="note">
          <StatusBadge label="试算口径" status="待复核" size="sm" />
          <span>当前利润预览由 active quote 与费用台账 / 归因数据派生；尚未接入 sales_orders，退款口径不完整，不可作为正式经营利润。</span>
        </div>

        {!futureWriteApis ? (
          <div className="profit-dashboard__lock" role="status">
            <StatusBadge label="只读" status="历史只读" size="sm" />
            <span>{futureWritesReadOnlyMessage}</span>
          </div>
        ) : null}

        <SummaryKpis canViewSensitive={canViewSensitive} summary={profitData.summary} />

        <section className="profit-dashboard__panel">
          <SectionHeader description="销售总额 - 退款 - 产品 BOM 测算成本 - 快递成本 - 渠道费用 = 渠道贡献利润。" title="利润拆解" />
          {profitData.waterfall.length > 0 ? (
            <ProfitWaterfall sensitive={!canViewSensitive} steps={profitData.waterfall} />
          ) : (
            <EmptyState description="后端数据缺失或已脱敏，当前无法生成真实利润瀑布。" title="利润瀑布暂不可用" />
          )}
        </section>

        <section className="profit-dashboard__panel">
          <SectionHeader
            action={
              reportingMonth ? <span className="ds-value ds-value--muted">数据月份：{reportingMonth}</span> : undefined
            }
            description="渠道贡献利润不是法定净利润；费用来自后端费用台账和调整记录。"
            title="渠道贡献利润明细"
          />
          <ChannelContributionTable allRows={profitData.channelContribution} canViewSensitive={canViewSensitive} filters={filters} rows={filteredChannels} onFilterChange={setFilters} onOpen={setSelectedChannel} />
        </section>

        <section className="profit-dashboard__panel">
          <SectionHeader description="达人费用与投放费用按活动归因到渠道贡献利润。" title="达人投放贡献" />
          <InfluencerTable canViewSensitive={canViewSensitive} rows={profitData.influencers} />
        </section>

        <section className="profit-dashboard__panel">
          <SectionHeader description="按 SKU 维度展示销量、产品毛利、履约后利润与渠道贡献利润。" title="SKU 贡献" />
          <SalesUnitTable canViewSensitive={canViewSensitive} rows={profitData.salesUnits} />
        </section>

        <section className="profit-dashboard__panel">
          <SectionHeader description="费用台账来自后端接口，第三方账单接入后会在同表合并。" title="费用台账" />
          <ExpenseWritePanel canEdit={canEditExpense && futureWriteApis} onSaved={() => setReloadToken((value) => value + 1)} />
          <ExpenseLedgerTable canViewSensitive={canViewSensitive} rows={profitData.expenseLedger} />
        </section>

        <ChannelContributionDrawer canViewSensitive={canViewSensitive} row={selectedChannel} onClose={() => setSelectedChannel(null)} />
      </div>
    </ProfitDashboardShell>
  );
}
