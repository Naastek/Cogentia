import { useEffect, useMemo, useRef, useState } from 'react';
import writeExcelFile from 'write-excel-file/browser';
import {
  AppShell,
  AuditLogTimeline,
  Button,
  DataTable,
  DatePicker,
  DateText,
  DetailDrawer,
  EmptyState,
  ErrorState,
  FeedbackNotice,
  InfoTooltip,
  LoadingState,
  MoneyText,
  NoPermissionState,
  OperationButton,
  PageHeader,
  PercentText,
  Select,
  StatusBadge,
  useReducedMotion,
  VersionTimeline,
  writePermissionDisabledReason
} from '@ds';
import type { Column, SortState } from '@ds/components';
import { usePermission } from '@lib/permission';
import { isMonthLocked, useMonthCloseLocks, type MonthCloseLockMap } from '@lib/month-close';
import {
  buildChannelQuoteResource,
  createChannelQuote,
  listChannelQuotes,
  listInfluencerCommissionModes,
  listQuoteHistory,
  type ChannelQuoteResource,
  type ChannelQuoteRecord,
  type InfluencerCommissionRecord,
  type QuoteHistoryRecord
} from '../../api/services/channelQuotes';
import { listSalesUnits, type ProductTableRow } from '../../api/services/products';
import { futureWritesReadOnlyMessage } from '../../api/services/capabilities';
import { beginAppOperation, notifyApiError } from '../../app/feedbackAdapter';
import { getApiErrorMessage } from '../../api/errorGuidance';
import { appNavCenters } from '../../app/routes';
import './ChannelQuotePage.css';

type FilterValue = Record<string, unknown>;

type DateRangeFilterValue = {
  from: string;
  to: string;
};

interface SkuCoverageRow extends Record<string, unknown> {
  id: string;
  salesUnitCode: string;
  salesUnitName: string;
  channel: string;
  channelLabel: string;
  currentVersion: string;
  nextVersion: string;
  coveredHistoryCount: number;
  coverage: string;
  status: string;
}

function noop() {
  return undefined;
}

const platformChannelKeys: Record<string, string> = {
  微信视频号: 'weixin_video',
  拼多多: 'pdd',
  天猫: 'tmall',
  淘宝: 'taobao',
  抖音店铺: 'douyin_shop',
  京东店铺: 'jd',
  小红书: 'xiaohongshu'
};

function queryState() {
  return new URLSearchParams(window.location.search).get('state');
}

function ChannelQuoteShell({
  children
}: {
  children: React.ReactNode;
}) {
  return (
    <AppShell
      activeCenter="sales"
      activePage="sales-quotes"
      navModel={appNavCenters}
    >
      {children}
    </AppShell>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="channel-quotes__field">
      <span className="channel-quotes__field-label">{label}</span>
      <span className="channel-quotes__field-value">{children}</span>
    </div>
  );
}

function SectionHeader({
  title,
  description,
  action
}: {
  title: string;
  description?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="channel-quotes__section-header">
      <div className="channel-quotes__section-title">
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
type ProfitFieldKey = 'estimatedProductCost' | 'estimatedFulfillmentCost' | 'estimatedProfit' | 'estimatedProfitRate';

const profitFieldKeys: ProfitFieldKey[] = ['estimatedProductCost', 'estimatedFulfillmentCost', 'estimatedProfit', 'estimatedProfitRate'];

function hasOwnField(row: Record<string, unknown>, key: string) {
  return Object.prototype.hasOwnProperty.call(row, key);
}

function hasProfitFields(row: ChannelQuoteRecord) {
  return profitFieldKeys.some((key) => hasOwnField(row, key));
}

function profitNumber(row: ChannelQuoteRecord, key: ProfitFieldKey) {
  const value = row[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function profitRatePercent(row: ChannelQuoteRecord) {
  const value = profitNumber(row, 'estimatedProfitRate');
  return value === null ? null : value * 100;
}

function quoteStatusLabel(row: ChannelQuoteRecord) {
  const status = typeof row.status === 'string' ? row.status.trim() : '';
  if (status) {
    return status;
  }
  if (row.quoteStatus === 'active') {
    return '已生效';
  }
  if (row.quoteStatus === 'future') {
    return '待生效';
  }
  if (row.quoteStatus === 'expired') {
    return '已失效';
  }
  if (row.quoteStatus === 'voided') {
    return '已作废';
  }
  return String(row.quoteStatus || '未知状态');
}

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

async function exportChannelQuoteWorkbook(quotes: ChannelQuoteRecord[], history: QuoteHistoryRecord[]) {
  const quoteRows = quotes.map((quote) => ({ ...quote, status: quoteStatusLabel(quote) }));
  const rows: SheetCell[][] = [['店铺报价管理'], []];
  appendSheetTable(
    rows,
    '当前报价',
    [
      { key: 'id', label: '报价编号' },
      { key: 'quoteVersion', label: '版本' },
      { key: 'status', label: '状态' },
      { key: 'channelLabel', label: '平台' },
      { key: 'shop', label: '店铺' },
      { key: 'salesUnitCode', label: '货品编号' },
      { key: 'salesUnitName', label: '货品名称' },
      { key: 'quotePrice', label: '报价金额' },
      { key: 'floorPrice', label: '底价' },
      { key: 'effectiveFrom', label: '生效起' },
      { key: 'effectiveTo', label: '生效止' },
      { key: 'ownerUser', label: '负责人' }
    ],
    quoteRows
  );
  appendSheetTable(
    rows,
    '报价历史',
    [
      { key: 'quoteId', label: '报价编号' },
      { key: 'quoteVersion', label: '版本' },
      { key: 'salesUnitCode', label: '货品编号' },
      { key: 'channelLabel', label: '平台' },
      { key: 'quotePrice', label: '报价金额' },
      { key: 'effectiveFrom', label: '生效起' },
      { key: 'effectiveTo', label: '生效止' },
      { key: 'status', label: '状态' },
      { key: 'createdBy', label: '创建人' },
      { key: 'changeReason', label: '变更原因' }
    ],
    history
  );

  await writeExcelFile(rows, {
    sheet: '店铺报价',
    columns: Array.from({ length: 12 }, () => ({ width: 18 }))
  }).toFile(`channel_quotes_${new Date().toISOString().slice(0, 10)}.xlsx`);
}

function QuoteWritePanel({
  canCreate,
  onSaved,
  quotes,
  salesUnits
}: {
  canCreate: boolean;
  onSaved: () => void;
  quotes: ChannelQuoteRecord[];
  salesUnits: ProductTableRow[];
}) {
  const salesUnitOptions = Array.from(
    new Map(
      salesUnits
        .map((salesUnit) => {
          const code = String(salesUnit.salesUnitCode ?? salesUnit.salesUnitId ?? '').trim();
          if (!code) {
            return null;
          }
          return [
            code,
            {
              code,
              name: String(salesUnit.name ?? salesUnit.salesUnitName ?? code),
              productRef: String(salesUnit.productId ?? salesUnit.productRef ?? '')
            }
          ] as const;
        })
        .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
    ).values()
  );
  const channelOptions = Array.from(new Map(quotes.map((quote) => [quote.channelLabel, quote.channel])).entries()).map(([label, value]) => ({
    label,
    value
  }));
  const shopOptions = Array.from(new Set(quotes.filter((quote) => quote.channelLabel === (channelOptions[0]?.label ?? '')).map((quote) => quote.shop)));
  const ownerOptions = Array.from(new Set(quotes.map((quote) => quote.ownerUser).filter(Boolean)));
  const defaultSalesUnit = salesUnitOptions[0];
  const defaultChannel = channelOptions[0] ?? { label: '抖音店铺', value: 'douyin_shop' };
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    channel: defaultChannel.value,
    channelLabel: defaultChannel.label,
    shop: shopOptions[0] ?? '',
    salesUnitCode: defaultSalesUnit?.code ?? '',
    salesUnitName: defaultSalesUnit?.name ?? '',
    productRef: defaultSalesUnit?.productRef ?? '',
    quotePrice: '',
    floorPrice: '',
    effectiveFrom: new Date().toISOString().slice(0, 10),
    ownerUser: ownerOptions[0] ?? ''
  });
  function parseQuoteNumber(value: string) {
    const normalized = value.trim();
    if (!normalized) {
      return null;
    }
    const parsed = Number(normalized);
    return Number.isFinite(parsed) ? parsed : null;
  }

  const quotePrice = parseQuoteNumber(form.quotePrice);
  const floorPrice = parseQuoteNumber(form.floorPrice);
  const belowFloor = quotePrice !== null && floorPrice !== null && quotePrice < floorPrice;

  function updateField(key: keyof typeof form, value: string) {
    setForm((valueMap) => ({ ...valueMap, [key]: value }));
    setFormError(null);
  }

  function selectPlatform(platform: string) {
    const nextShops = Array.from(new Set(quotes.filter((quote) => quote.channelLabel === platform).map((quote) => quote.shop)));
    setForm((valueMap) => ({
      ...valueMap,
      channel: platformChannelKeys[platform] ?? valueMap.channel,
      channelLabel: platform,
      shop: nextShops[0] ?? valueMap.shop
    }));
  }

  function selectSalesUnit(code: string) {
    const unit = salesUnitOptions.find((item) => item.code === code) ?? defaultSalesUnit;
    setForm((valueMap) => ({
      ...valueMap,
      salesUnitCode: unit?.code ?? code,
      salesUnitName: unit?.name ?? code,
      productRef: unit?.productRef ?? valueMap.productRef
    }));
  }

  async function saveQuote() {
    if (quotePrice === null || floorPrice === null) {
      setFormError('报价金额和底价必须是有效数字，空字段不会按 0 保存。');
      return;
    }
    const operation = beginAppOperation('正在保存店铺报价…', { dedupeKey: 'channel-quote-save' });
    setSaving(true);
    try {
      await createChannelQuote({
        ...form,
        quotePrice,
        floorPrice
      });
      operation.update({ message: '店铺报价已保存，旧报价会保留为历史记录。', tone: 'success' });
      onSaved();
    } catch (error) {
      operation.dismiss();
      notifyApiError(error, '店铺报价保存失败，请稍后重试。', { dedupeKey: 'channel-quote-save' });
    } finally {
      setSaving(false);
    }
  }

  if (!canCreate) {
    return null;
  }

  return (
    <section className="channel-quotes__panel">
      <SectionHeader description="新增报价会写入数据库；同店铺同货品的旧生效报价会自动失效但不会物理删除。" title="新增报价" />
      <div className="channel-quotes__write-grid">
        <label className="channel-quotes__write-field">
          <span>平台</span>
          <Select
            ariaLabel="平台"
            onValueChange={selectPlatform}
            options={(channelOptions.length > 0 ? channelOptions : [{ label: form.channelLabel, value: form.channel }]).map((channel) => ({
              label: channel.label,
              value: channel.label
            }))}
            value={form.channelLabel}
          />
        </label>
        <label className="channel-quotes__write-field">
          <span>店铺</span>
          <input className="ds-input" value={form.shop} onChange={(event) => updateField('shop', event.target.value)} />
        </label>
        <label className="channel-quotes__write-field">
          <span>货品编号</span>
          {salesUnitOptions.length > 0 ? (
            <Select
              ariaLabel="货品编号"
              onValueChange={selectSalesUnit}
              options={salesUnitOptions.map((unit) => ({ label: `${unit.code} / ${unit.name}`, value: unit.code }))}
              value={form.salesUnitCode}
            />
          ) : (
            <input className="ds-input" value={form.salesUnitCode} onChange={(event) => updateField('salesUnitCode', event.target.value)} />
          )}
        </label>
        <label className="channel-quotes__write-field">
          <span>报价金额</span>
          <input className="ds-input" value={form.quotePrice} onChange={(event) => updateField('quotePrice', event.target.value)} />
        </label>
        <label className="channel-quotes__write-field">
          <span>最低允许价</span>
          <input className="ds-input" value={form.floorPrice} onChange={(event) => updateField('floorPrice', event.target.value)} />
        </label>
        <label className="channel-quotes__write-field">
          <span>生效日期</span>
          <DatePicker ariaLabel="生效日期" value={form.effectiveFrom} onValueChange={(value) => updateField('effectiveFrom', value)} />
        </label>
        <label className="channel-quotes__write-field">
          <span>负责人</span>
          {ownerOptions.length > 0 ? (
            <Select
              ariaLabel="负责人"
              onValueChange={(nextValue) => updateField('ownerUser', nextValue)}
              options={ownerOptions.map((owner) => ({ label: owner, value: owner }))}
              value={form.ownerUser}
            />
          ) : (
            <input className="ds-input" value={form.ownerUser} onChange={(event) => updateField('ownerUser', event.target.value)} />
          )}
        </label>
      </div>
      {belowFloor ? (
        <FeedbackNotice tone="warning" title="当前报价低于最低允许价">保存后会保留高风险标记。</FeedbackNotice>
      ) : null}
      {formError ? <FeedbackNotice tone="warning">{formError}</FeedbackNotice> : null}
      <div className="channel-quotes__inline">
        <Button loading={saving} loadingLabel="正在保存" onClick={() => void saveQuote()} variant="primary">保存店铺报价</Button>
      </div>
    </section>
  );
}

function quoteLifecycleRank(status: ChannelQuoteRecord['quoteStatus']) {
  if (status === 'active') {
    return 0;
  }
  if (status === 'future') {
    return 1;
  }
  if (status === 'expired') {
    return 2;
  }
  return 3;
}

function sortQuoteRows<T extends Record<string, unknown>>(rows: T[], sort: SortState) {
  return [...rows].sort((a, b) => {
    const left = a[sort.field];
    const right = b[sort.field];
    const leftValue = typeof left === 'number' ? left : String(left ?? '');
    const rightValue = typeof right === 'number' ? right : String(right ?? '');
    if (leftValue < rightValue) {
      return sort.direction === 'asc' ? -1 : 1;
    }
    if (leftValue > rightValue) {
      return sort.direction === 'asc' ? 1 : -1;
    }
    return 0;
  });
}

function isEditableMonth(quote: ChannelQuoteRecord, locks: MonthCloseLockMap) {
  return !isMonthLocked(quote.settlementMonth, locks);
}

function filterDateRange(value: unknown): DateRangeFilterValue {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { from: '', to: '' };
  }
  const range = value as Partial<Record<keyof DateRangeFilterValue, unknown>>;
  return {
    from: typeof range.from === 'string' ? range.from : '',
    to: typeof range.to === 'string' ? range.to : ''
  };
}

function effectiveDatesIntersect(effectiveFrom: string, effectiveTo: string | null | undefined, value: unknown) {
  const range = filterDateRange(value);
  if (!range.from && !range.to) {
    return true;
  }
  if (range.to && effectiveFrom > range.to) {
    return false;
  }
  if (range.from && effectiveTo && effectiveTo < range.from) {
    return false;
  }
  return true;
}

function matchesFilters(row: ChannelQuoteRecord, filters: FilterValue) {
  const keyword = String(filters.keyword ?? '').trim().toLowerCase();

  if (keyword) {
    const haystack = [row.id, row.channelLabel, row.shop, row.campaign, row.salesUnitCode, row.salesUnitName, row.ownerUser]
      .join(' ')
      .toLowerCase();
    if (!haystack.includes(keyword)) {
      return false;
    }
  }
  if (filters.channel && row.channel !== filters.channel) {
    return false;
  }
  if (filters.salesUnit && row.salesUnitCode !== filters.salesUnit) {
    return false;
  }
  if (filters.shop && row.shop !== filters.shop) {
    return false;
  }
  if (filters.quoteStatus && row.quoteStatus !== filters.quoteStatus) {
    return false;
  }
  if (filters.commissionMode && row.commissionMode !== filters.commissionMode) {
    return false;
  }
  if (filters.belowFloorOnly === true && !row.belowFloor) {
    return false;
  }
  if (filters.ownerUser && row.ownerUser !== filters.ownerUser) {
    return false;
  }
  if (!effectiveDatesIntersect(row.effectiveFrom, row.effectiveTo, filters.effectiveDateRange)) {
    return false;
  }
  return true;
}

function matchesSkuCoverageFilters(row: SkuCoverageRow, filters: FilterValue) {
  const keyword = String(filters.keyword ?? '').trim().toLowerCase();
  if (keyword) {
    const haystack = [row.salesUnitCode, row.salesUnitName, row.channelLabel, row.currentVersion, row.nextVersion, row.coverage, row.status]
      .join(' ')
      .toLowerCase();
    if (!haystack.includes(keyword)) {
      return false;
    }
  }
  if (filters.channel && row.channel !== filters.channel) {
    return false;
  }
  if (filters.salesUnit && row.salesUnitCode !== filters.salesUnit) {
    return false;
  }
  if (filters.coverageStatus && row.status !== filters.coverageStatus) {
    return false;
  }
  if (filters.hasFutureVersion === true && row.nextVersion === '—') {
    return false;
  }
  return true;
}

function matchesHistoryFilters(row: QuoteHistoryRecord, filters: FilterValue) {
  const keyword = String(filters.keyword ?? '').trim().toLowerCase();
  if (keyword) {
    const haystack = [row.quoteId, row.quoteVersion, row.salesUnitCode, row.channelLabel, row.discount, row.commissionModeLabel, row.status, row.createdBy, row.changeReason]
      .join(' ')
      .toLowerCase();
    if (!haystack.includes(keyword)) {
      return false;
    }
  }
  if (filters.channel && row.channel !== filters.channel) {
    return false;
  }
  if (filters.salesUnit && row.salesUnitCode !== filters.salesUnit) {
    return false;
  }
  if (filters.status && row.status !== filters.status) {
    return false;
  }
  if (filters.commissionMode && row.commissionMode !== filters.commissionMode) {
    return false;
  }
  if (!effectiveDatesIntersect(row.effectiveFrom, row.effectiveTo, filters.effectiveDateRange)) {
    return false;
  }
  return true;
}

function ChannelQuoteStatePage({ state }: { state: string | null }) {
  if (state === 'loading') {
    return (
      <ChannelQuoteShell>
        <div className="channel-quotes">
          <LoadingState label="正在加载店铺报价" skeleton={{ rows: 2, variant: 'detail' }} />
          <div className="channel-quotes__kpis">
            <LoadingState label="正在加载报价概览" skeleton={{ rows: 6, variant: 'kpi' }} />
          </div>
          <LoadingState label="正在加载报价列表" skeleton={{ rows: 8, variant: 'table' }} />
        </div>
      </ChannelQuoteShell>
    );
  }

  if (state === 'error') {
    return (
      <ChannelQuoteShell>
        <ErrorState description="店铺报价数据加载失败" errorCode="CHANNEL_QUOTE_500" onRetry={noop} />
      </ChannelQuoteShell>
    );
  }

  if (state === 'empty') {
    return (
      <ChannelQuoteShell>
        <EmptyState description="当前筛选下没有报价，历史报价不会被物理删除。" title="暂无店铺报价" />
      </ChannelQuoteShell>
    );
  }

  if (state === 'no-permission') {
    return (
      <ChannelQuoteShell>
        <NoPermissionState description="当前角色不能进入店铺报价管理页面" requiredPermission="quote.view" />
      </ChannelQuoteShell>
    );
  }

  return null;
}

function SkuVersionSummary({ rows, canViewSensitive }: { rows: ChannelQuoteRecord[]; canViewSensitive: boolean }) {
  const activeRows = rows.filter((row) => row.quoteStatus === 'active');
  const futureRows = rows.filter((row) => row.quoteStatus === 'future');
  const skuCount = new Set(rows.map((row) => row.salesUnitCode)).size;
  const channelCount = new Set(rows.map((row) => row.channel)).size;
  const belowFloorSkuCount = new Set(rows.filter((row) => row.belowFloor).map((row) => row.salesUnitCode)).size;

  const summaryItems = [
    { label: '已覆盖货品', value: skuCount, tone: 'blue' },
    { label: '当前生效版本', value: activeRows.length, tone: 'green' },
    { label: '待生效版本', value: futureRows.length, tone: 'amber' },
    canViewSensitive ? { label: '低于底价货品', value: belowFloorSkuCount, tone: belowFloorSkuCount > 0 ? 'red' : 'green' } : null,
    { label: '店铺覆盖', value: channelCount, tone: 'purple' }
  ].filter((item): item is { label: string; tone: string; value: number } => Boolean(item));

  return (
    <div className="channel-quotes__sku-summary" aria-label="货品价格版本总览">
      {summaryItems.map((item) => (
        <div className="channel-quotes__summary-item" data-tone={item.tone} key={item.label}>
          <span>{item.label}</span>
          <strong>{item.value}</strong>
        </div>
      ))}
    </div>
  );
}

function SkuVersionCoverage({ quotes, history }: { quotes: ChannelQuoteRecord[]; history: QuoteHistoryRecord[] }) {
  const [coverageFilters, setCoverageFilters] = useState<FilterValue>({});
  const [coverageSort, setCoverageSort] = useState<SortState>({ field: 'salesUnitCode', direction: 'asc' });
  const rows = useMemo<SkuCoverageRow[]>(() => {
    const keys = Array.from(new Set([...quotes.map((row) => `${row.salesUnitCode}__${row.channel}`), ...history.map((row) => `${row.salesUnitCode}__${row.channel}`)]));
    return keys.map((key) => {
      const [rawSalesUnitCode, rawChannel] = key.split('__');
      const salesUnitCode = rawSalesUnitCode ?? '';
      const channel = rawChannel ?? '';
      const quoteRows = quotes.filter((row) => row.salesUnitCode === salesUnitCode && row.channel === channel);
      const historyRows = history.filter((row) => row.salesUnitCode === salesUnitCode && row.channel === channel);
      const active = quoteRows.find((row) => row.quoteStatus === 'active');
      const future = quoteRows.find((row) => row.quoteStatus === 'future');
      const reference = active ?? future ?? quoteRows[0] ?? historyRows[0];
      const coveredHistoryCount = historyRows.filter((row) => row.status === '已失效' || row.status === '已作废').length;
      const coverage = [
        active ? `${active.quoteVersion} 当前生效` : '暂无当前版本',
        future ? `${future.quoteVersion} 待生效后覆盖当前版本` : null,
        coveredHistoryCount > 0 ? `已覆盖 ${coveredHistoryCount} 个历史版本` : '暂无覆盖历史'
      ].filter(Boolean).join('，');

      return {
        id: key,
        salesUnitCode,
        salesUnitName: 'salesUnitName' in reference ? String(reference.salesUnitName ?? '') : '历史货品',
        channel,
        channelLabel: String(reference.channelLabel ?? channel),
        currentVersion: active?.quoteVersion ?? '—',
        nextVersion: future?.quoteVersion ?? '—',
        coveredHistoryCount,
        coverage,
        status: future ? '待生效' : active ? quoteStatusLabel(active) : '已失效'
      };
    });
  }, [history, quotes]);
  const filterOptions = useMemo(
    () => ({
      channels: Array.from(new Map(rows.map((row) => [row.channel, row.channelLabel])).entries()).map(([value, label]) => ({ label, value })),
      salesUnits: Array.from(new Set(rows.map((row) => row.salesUnitCode))).map((value) => ({ label: value, value })),
      statuses: Array.from(new Set(rows.map((row) => row.status))).map((value) => ({ label: value, value }))
    }),
    [rows]
  );
  const filteredRows = useMemo(
    () => sortQuoteRows(rows.filter((row) => matchesSkuCoverageFilters(row, coverageFilters)), coverageSort),
    [coverageFilters, coverageSort, rows]
  );

  return (
    <div className="channel-quotes__coverage" aria-label="货品店铺报价覆盖关系">
      <DataTable
        columns={[
          { key: 'salesUnitCode', sortable: true, title: '货品编号', width: 112 },
          { key: 'salesUnitName', sortable: true, title: '货品名称', width: 220 },
          { key: 'channelLabel', sortable: true, title: '平台', width: 96 },
          { key: 'currentVersion', sortable: true, title: '当前版本', width: 104 },
          { key: 'nextVersion', sortable: true, title: '待生效版本', width: 112 },
          { key: 'coveredHistoryCount', sortable: true, title: '覆盖历史', type: 'quantity', width: 108 },
          { key: 'coverage', title: '覆盖关系', width: 320 },
          { key: 'status', sortable: true, title: '状态', type: 'status', width: 104 }
        ]}
        density="compact"
        emptyState={{ title: '暂无货品覆盖关系', description: '当前筛选下没有匹配的货品店铺报价关系。' }}
        filters={[
          { key: 'channel', field: 'channelLabel', label: '平台', options: filterOptions.channels, type: 'select' },
          { key: 'salesUnit', field: 'salesUnitCode', label: '货品', options: filterOptions.salesUnits, type: 'select' },
          { key: 'coverageStatus', field: 'status', label: '覆盖状态', options: filterOptions.statuses, type: 'select' },
          { key: 'hasFutureVersion', field: 'nextVersion', label: '有待生效版本', type: 'boolean' }
        ]}
        filterValue={coverageFilters}
        manualFiltering
        onFilterChange={setCoverageFilters}
        onSortChange={setCoverageSort}
        preferenceKey="channel-quotes.coverage"
        quickSearch
        rowKey="id"
        rowStatus={(row) => (String(row.status) === '待生效' ? 'pending' : String(row.status) === '低于底价' ? 'danger' : 'active')}
        rows={filteredRows}
        sort={coverageSort}
      />
    </div>
  );
}

function CurrentQuoteTable({
  rows,
  canViewSensitive,
  filters,
  filterOptions,
  onFilterChange,
  onOpenQuote,
  sort,
  onSortChange
}: {
  rows: ChannelQuoteRecord[];
  canViewSensitive: boolean;
  filters: FilterValue;
  filterOptions: {
    channels: Array<{ label: string; value: string | number }>;
    salesUnits: Array<{ label: string; value: string | number }>;
    shops: Array<{ label: string; value: string | number }>;
    commissionModes: Array<{ label: string; value: string | number }>;
    owners: Array<{ label: string; value: string | number }>;
  };
  onFilterChange: (value: FilterValue) => void;
  onOpenQuote: (row: ChannelQuoteRecord) => void;
  sort: SortState;
  onSortChange: (sort: SortState) => void;
}) {
  const showProfitColumns = canViewSensitive && rows.some(hasProfitFields);
  const profitColumns: Column<ChannelQuoteRecord>[] = showProfitColumns
    ? [
        {
          key: 'estimatedProductCost',
          render: (row) => <MoneyText value={profitNumber(row, 'estimatedProductCost')} />,
          sortable: true,
          title: '预估货品成本',
          width: 132
        },
        {
          key: 'estimatedFulfillmentCost',
          render: (row) => <MoneyText value={profitNumber(row, 'estimatedFulfillmentCost')} />,
          sortable: true,
          title: '预估履约成本',
          width: 132
        },
        {
          key: 'estimatedProfit',
          render: (row) => <MoneyText colored value={profitNumber(row, 'estimatedProfit')} />,
          sortable: true,
          title: '预估利润',
          width: 120
        },
        {
          key: 'estimatedProfitRate',
          render: (row) => <PercentText value={profitRatePercent(row)} />,
          sortable: true,
          title: '预估利润率',
          width: 116
        }
      ]
    : [];
  const riskColumns: Column<ChannelQuoteRecord>[] = canViewSensitive
    ? [
        {
          key: 'belowFloor',
          title: '低于底价',
          render: (row) => <StatusBadge label={row.belowFloor ? '低于底价' : '安全'} status={row.belowFloor ? '低于底价' : '启用'} size="sm" />,
          width: 112
        }
      ]
    : [];
  const columns: Column<ChannelQuoteRecord>[] = [
    { key: 'id', sortable: true, title: '报价编号', width: 132 },
    { key: 'quoteVersion', sortable: true, title: '版本', width: 80 },
    {
      key: 'quoteStatus',
      render: (row) => <StatusBadge status={quoteStatusLabel(row)} size="sm" />,
      sortable: true,
      title: '状态',
      width: 104
    },
    { key: 'channelLabel', sortable: true, title: '平台', width: 92 },
    { key: 'shop', sortable: true, title: '店铺', width: 150 },
    { key: 'salesUnitCode', sortable: true, title: '货品编号', width: 112 },
    { key: 'salesUnitName', title: '货品名称', width: 210 },
    { key: 'quotePrice', sensitive: !canViewSensitive, sortable: true, title: '报价金额', type: 'money', width: 120 },
    { key: 'floorPrice', sensitive: !canViewSensitive, sortable: true, title: '底价', type: 'money', width: 112 },
    ...profitColumns,
    { key: 'discountType', title: '优惠方式', width: 108 },
    { key: 'discountValue', title: '优惠值', width: 132 },
    ...riskColumns,
    { key: 'commissionModeLabel', title: '费用规则', width: 148 },
    { key: 'effectiveFrom', sortable: true, title: '生效起', type: 'date', width: 112 },
    {
      key: 'effectiveTo',
      title: '生效止',
      render: (row) => <DateText value={row.effectiveTo} />,
      width: 112
    },
    { key: 'ownerUser', title: '负责人', width: 150 },
    {
      key: 'action',
      reorderable: false,
      title: '操作',
      render: (row) => (
        <div className="channel-quotes__row-actions">
          <OperationButton
            kind="detail"
            onClick={(event) => {
              event.stopPropagation();
              onOpenQuote(row);
            }}
          />
        </div>
      ),
      width: 150
    }
  ];

  return (
    <DataTable
      columns={columns}
      density="compact"
      emptyState={{ title: '无当前报价', description: '当前筛选没有命中的生效或待生效报价。' }}
      filters={[
        { key: 'channel', field: 'channelLabel', label: '平台', options: filterOptions.channels, type: 'select' },
        { key: 'salesUnit', field: 'salesUnitCode', label: '货品', options: filterOptions.salesUnits, type: 'select' },
        { key: 'shop', label: '店铺', options: filterOptions.shops, type: 'select' },
        {
          key: 'quoteStatus',
          field: 'status',
          label: '报价状态',
          options: [
            { label: '当前有效', value: 'active' },
            { label: '未来生效', value: 'future' },
            { label: '已失效', value: 'expired' }
          ],
          type: 'select'
        },
        { key: 'commissionMode', field: 'commissionModeLabel', label: '费用规则', options: filterOptions.commissionModes, type: 'select' },
        ...(canViewSensitive ? [{ key: 'belowFloorOnly', field: 'belowFloor', label: '仅看低于底价', type: 'boolean' as const }] : []),
        { key: 'effectiveDateRange', field: 'effectiveFrom', label: '生效日期', placeholder: '选择日期范围', type: 'dateRange' },
        { key: 'ownerUser', label: '负责人', options: filterOptions.owners, type: 'select' }
      ]}
      filterValue={filters}
      manualFiltering
      onFilterChange={onFilterChange}
      onRowClick={onOpenQuote}
      onSortChange={onSortChange}
      preferenceKey="channel-quotes.current"
      quickSearch
      rowKey="id"
      rowStatus={(row) => (canViewSensitive && row.belowFloor ? 'danger' : row.quoteStatus === 'future' ? 'pending' : 'active')}
      rows={rows}
      sort={sort}
      toolbar={{ columnToggle: true, densityToggle: true, export: { scope: 'channel_quotes', permission: 'export.excel' } }}
    />
  );
}

function QuoteHistoryTable({ rows, canViewSensitive }: { rows: QuoteHistoryRecord[]; canViewSensitive: boolean }) {
  const [historyFilters, setHistoryFilters] = useState<FilterValue>({});
  const [historySort, setHistorySort] = useState<SortState>({ field: 'effectiveFrom', direction: 'desc' });
  const filterOptions = useMemo(
    () => ({
      channels: Array.from(new Map(rows.map((row) => [row.channel, row.channelLabel])).entries()).map(([value, label]) => ({ label, value })),
      salesUnits: Array.from(new Set(rows.map((row) => row.salesUnitCode))).map((value) => ({ label: value, value })),
      statuses: Array.from(new Set(rows.map((row) => row.status).filter((value): value is string => Boolean(value)))).map((value) => ({ label: value, value })),
      commissionModes: Array.from(new Map(rows.map((row) => [String(row.commissionMode ?? ''), String(row.commissionModeLabel ?? '未设置')])).entries())
        .filter(([value]) => Boolean(value))
        .map(([value, label]) => ({ label, value }))
    }),
    [rows]
  );
  const filteredRows = useMemo(
    () => sortQuoteRows(rows.filter((row) => matchesHistoryFilters(row, historyFilters)), historySort),
    [historyFilters, historySort, rows]
  );
  const columns: Column<QuoteHistoryRecord>[] = [
    { key: 'quoteId', sortable: true, title: '报价编号', width: 132 },
    { key: 'quoteVersion', sortable: true, title: '版本', width: 80 },
    { key: 'salesUnitCode', sortable: true, title: '货品编号', width: 116 },
    { key: 'channelLabel', sortable: true, title: '平台', width: 92 },
    { key: 'quotePrice', sensitive: !canViewSensitive, sortable: true, title: '报价金额', type: 'money', width: 120 },
    { key: 'discount', title: '优惠', width: 128 },
    { key: 'commissionModeLabel', sortable: true, title: '费用规则', width: 148 },
    { key: 'effectiveFrom', sortable: true, title: '生效起', type: 'date', width: 112 },
    {
      key: 'effectiveTo',
      title: '生效止',
      render: (row) => <DateText value={row.effectiveTo} />,
      width: 112
    },
    { key: 'status', sortable: true, title: '状态', type: 'status', width: 104 },
    { key: 'createdBy', title: '创建人', width: 150 },
    { key: 'changeReason', title: '变更原因', width: 260 }
  ];

  return (
    <div className="channel-quotes__history" aria-label="报价历史表格">
      <DataTable
        columns={columns}
        density="compact"
        emptyState={{ title: '暂无报价历史', description: '当前筛选下没有匹配的历史报价。' }}
        filters={[
          { key: 'channel', field: 'channelLabel', label: '平台', options: filterOptions.channels, type: 'select' },
          { key: 'salesUnit', field: 'salesUnitCode', label: '货品', options: filterOptions.salesUnits, type: 'select' },
          { key: 'status', label: '历史状态', options: filterOptions.statuses, type: 'select' },
          { key: 'commissionMode', field: 'commissionModeLabel', label: '费用规则', options: filterOptions.commissionModes, type: 'select' },
          { key: 'effectiveDateRange', field: 'effectiveFrom', label: '生效日期', placeholder: '选择日期范围', type: 'dateRange' }
        ]}
        filterValue={historyFilters}
        manualFiltering
        onFilterChange={setHistoryFilters}
        onSortChange={setHistorySort}
        preferenceKey="channel-quotes.history"
        quickSearch
        rowKey="id"
        rowStatus={(row) => (row.status === '低于底价' ? 'danger' : row.status === '已失效' ? 'archived' : 'active')}
        rows={filteredRows}
        sort={historySort}
      />
    </div>
  );
}

function InfluencerCommissionTable({
  canViewSensitive,
  rows
}: {
  canViewSensitive: boolean;
  rows: InfluencerCommissionRecord[];
}) {
  const columns: Column<InfluencerCommissionRecord>[] = [
    { key: 'id', title: '规则编号', width: 132 },
    { key: 'relatedInfluencer', title: '达人', width: 160 },
    { key: 'relatedChannel', title: '平台', width: 112 },
    { key: 'commissionModeLabel', title: '佣金模式', width: 140 },
    { key: 'commissionBase', title: '计佣基数', width: 120 },
    { key: 'rate', sensitive: !canViewSensitive, title: '费率', type: 'percent', width: 100 },
    { key: 'fixedFee', sensitive: !canViewSensitive, title: '固定费用', type: 'money', width: 120 },
    { key: 'tierSummary', title: '阶梯说明', width: 180 },
    { key: 'effectiveFrom', title: '生效起', type: 'date', width: 112 },
    { key: 'effectiveTo', title: '生效止', type: 'date', width: 112 },
    { key: 'status', title: '状态', type: 'status', width: 104 }
  ];

  return (
    <DataTable
      columns={columns}
      density="compact"
      emptyState={{ title: '暂无达人佣金规则', description: '后端尚未返回达人佣金规则。' }}
      preferenceKey="channel-quotes.influencer-commissions"
      rowKey="id"
      rowStatus={(row) => (row.status === '已生效' ? 'active' : 'pending')}
      rows={rows}
    />
  );
}

function QuoteDrawerContent({
  quote,
  canViewSensitive,
  locked
}: {
  quote: ChannelQuoteRecord;
  canViewSensitive: boolean;
  locked: boolean;
}) {
  const showProfitBlock = canViewSensitive && hasProfitFields(quote);
  return (
    <div className="channel-quotes__drawer-grid">
      <div className="channel-quotes__grid">
        <Field label="报价标识">{quote.id}</Field>
        <Field label="平台 / 店铺">
          {quote.channelLabel} / {quote.shop}
        </Field>
        <Field label="货品">
          {quote.salesUnitCode} · {quote.salesUnitName}
        </Field>
        <Field label="产品引用">{quote.productRef}</Field>
        <Field label="报价金额">
          <MoneyText sensitive={!canViewSensitive} value={quote.quotePrice} />
        </Field>
        <Field label="底价">
          <MoneyText sensitive={!canViewSensitive} value={quote.floorPrice} />
        </Field>
        {canViewSensitive ? (
          <Field label="低于底价风险">
            <div className="channel-quotes__inline">
              <StatusBadge label={quote.belowFloor ? '低于底价' : '安全'} status={quote.belowFloor ? '低于底价' : '启用'} size="sm" />
              <PercentText value={quote.vsFloorPct} kind={(quote.vsFloorPct ?? 0) < 0 ? 'trend' : 'ratio'} />
            </div>
          </Field>
        ) : null}
        <Field label="优惠明细">
          {quote.discountType} · {quote.discountValue}
        </Field>
        <Field label="店铺费用规则">{quote.commissionModeLabel}</Field>
        <Field label="生效区间">
          <DateText range={[quote.effectiveFrom, quote.effectiveTo]} />
        </Field>
        <Field label="编辑状态">
          <div className="channel-quotes__inline">
            <StatusBadge label={locked ? '只读' : '可编辑'} status={locked ? '历史只读' : '启用'} size="sm" />
            <span>{locked ? '历史只读' : '当前版本'}</span>
          </div>
        </Field>
      </div>

      {showProfitBlock ? (
        <div className="channel-quotes__panel channel-quotes__panel--flat">
          <SectionHeader description="来自当前报价、货品预估成本和履约成本的利润测算。" title="利润预估" />
          <div className="channel-quotes__grid">
            <Field label="预估货品成本">
              <MoneyText value={profitNumber(quote, 'estimatedProductCost')} />
            </Field>
            <Field label="预估履约成本">
              <MoneyText value={profitNumber(quote, 'estimatedFulfillmentCost')} />
            </Field>
            <Field label="预估利润">
              <MoneyText colored value={profitNumber(quote, 'estimatedProfit')} />
            </Field>
            <Field label="预估利润率">
              <PercentText value={profitRatePercent(quote)} />
            </Field>
          </div>
        </div>
      ) : null}

      {canViewSensitive && quote.belowFloor ? (
        <div className="channel-quotes__warning" role="note">
          <StatusBadge status="低于底价" size="sm" />
          <span>报价低于当前产品最低允许价，仅做预警；报价单 / OA 审批深度流程暂不实现。</span>
        </div>
      ) : null}

      <div className="channel-quotes__panel channel-quotes__panel--flat">
        <SectionHeader description={`${quote.commissionBase} · ${quote.settlementMethod}`} title="店铺费用规则" />
        <div className="channel-quotes__grid">
          <Field label="费率">
            <PercentText sensitive={!canViewSensitive} value={quote.commissionRate} />
          </Field>
          <Field label="固定费用">
            <MoneyText sensitive={!canViewSensitive} value={quote.fixedFee} />
          </Field>
          <Field label="关联平台">{quote.channelLabel}</Field>
          <Field label="关联店铺 / 场景">{quote.shop}</Field>
        </div>
      </div>

      <div className="channel-quotes__panel channel-quotes__panel--flat">
        <SectionHeader description="新报价覆盖旧报价；历史报价不物理删除，不重算历史销售。" title="版本历史" />
        <VersionTimeline currentId={quote.currentVersionId ?? quote.versions?.[0]?.id ?? quote.id} versions={quote.versions ?? []} />
      </div>

      <div className="channel-quotes__panel channel-quotes__panel--flat">
        <SectionHeader description="真实审批和 OA 日志尚未接入，不生成占位操作记录。" title="操作记录" />
        {quote.auditLog ? (
          <AuditLogTimeline entries={quote.auditLog} />
        ) : (
          <EmptyState description="报价操作记录尚未接入真实操作日志。" title="操作记录尚未接入" />
        )}
      </div>
    </div>
  );
}

function QuoteDrawer({
  quote,
  canViewSensitive,
  locked,
  onClose
}: {
  quote: ChannelQuoteRecord | null;
  canViewSensitive: boolean;
  locked: boolean;
  onClose: () => void;
}) {
  if (!quote) {
    return null;
  }

  return (
    <DetailDrawer onClose={onClose} open status={quoteStatusLabel(quote)} subtitle={quote.salesUnitCode} title={`报价 ${quote.id}`} width="lg">
      <QuoteDrawerContent canViewSensitive={canViewSensitive} locked={locked} quote={quote} />
    </DetailDrawer>
  );
}

export function ChannelQuotePage({ futureWriteApis = false }: { futureWriteApis?: boolean }) {
  const state = queryState();
  const canViewPage = usePermission('quote.view');
  const reducedMotion = useReducedMotion();
  const canViewSensitive = usePermission('quote.field.view');
  const canCreate = usePermission('quote.create');
  const canViewSalesUnits = usePermission('salesUnit.view');
  const canExport = usePermission('export.excel');
  const createPanelRef = useRef<HTMLDivElement | null>(null);
  const forceLockedState = state === 'locked';
  const [filters, setFilters] = useState<FilterValue>({});
  const [selectedQuote, setSelectedQuote] = useState<ChannelQuoteRecord | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [quoteSort, setQuoteSort] = useState<SortState>({ field: 'effectiveFrom', direction: 'desc' });
  const [salesUnits, setSalesUnits] = useState<ProductTableRow[]>([]);
  const [resource, setResource] = useState<{ data: ChannelQuoteResource; loading: boolean; error: string | null }>(() => ({
    data: buildChannelQuoteResource([], [], []),
    loading: true,
    error: null
  }));
  const quoteData = resource.data;
  const settlementMonths = useMemo(
    () => Array.from(new Set(quoteData.quotes.map((quote) => quote.settlementMonth).filter(Boolean))),
    [quoteData.quotes]
  );
  const { locks: monthLocks } = useMonthCloseLocks(settlementMonths);

  useEffect(() => {
    if (!canViewPage) {
      setResource({
        data: buildChannelQuoteResource([], [], []),
        loading: false,
        error: null
      });
      return undefined;
    }

    let active = true;
    setResource((value) => ({ ...value, loading: true, error: null }));
    const salesUnitRequest = canViewSalesUnits ? listSalesUnits() : Promise.resolve({ data: [] as ProductTableRow[] });
    Promise.all([listChannelQuotes(), listQuoteHistory(), listInfluencerCommissionModes(), salesUnitRequest])
      .then(([quoteResponse, historyResponse, commissionResponse, salesUnitResponse]) => {
        if (!active) {
          return;
        }
        setResource({
          data: buildChannelQuoteResource(quoteResponse.data, historyResponse.data, commissionResponse.data),
          loading: false,
          error: null
        });
        setSalesUnits(salesUnitResponse.data);
      })
      .catch((error: unknown) => {
        if (!active) {
          return;
        }
        setResource({
          data: buildChannelQuoteResource([], [], []),
          loading: false,
          error: getApiErrorMessage(error, '店铺报价接口请求失败，请稍后重试。')
        });
        setSalesUnits([]);
      });

    return () => {
      active = false;
    };
  }, [canViewPage, canViewSalesUnits, reloadToken]);

  const filterOptions = useMemo(() => {
    const quotes = quoteData.quotes;
    return {
      channels: Array.from(new Map(quotes.map((quote) => [quote.channel, quote.channelLabel])).entries()).map(([value, label]) => ({ label, value })),
      salesUnits: Array.from(new Set(quotes.map((quote) => quote.salesUnitCode))).map((value) => ({ label: value, value })),
      shops: Array.from(new Set(quotes.map((quote) => quote.shop))).map((value) => ({ label: value, value })),
      owners: Array.from(new Set(quotes.map((quote) => quote.ownerUser))).map((value) => ({ label: value, value })),
      commissionModes: Array.from(new Map(quotes.map((quote) => [String(quote.commissionMode ?? ''), String(quote.commissionModeLabel ?? '未设置')])).entries())
        .filter(([value]) => Boolean(value))
        .map(([value, label]) => ({ label, value }))
    };
  }, [quoteData.quotes]);

  const currentQuotes = useMemo(
    () =>
      sortQuoteRows(
        quoteData.quotes
          .filter((quote) => quote.quoteStatus === 'active' || quote.quoteStatus === 'future')
          .filter((quote) => matchesFilters(quote, filters))
          .sort((a, b) => quoteLifecycleRank(a.quoteStatus) - quoteLifecycleRank(b.quoteStatus) || a.effectiveFrom.localeCompare(b.effectiveFrom)),
        quoteSort
      ),
    [filters, quoteData.quotes, quoteSort]
  );

  const statePage = ChannelQuoteStatePage({ state });
  const belowFloorQuotes = canViewSensitive ? quoteData.quotes.filter((quote) => quote.belowFloor) : [];
  const selectedQuoteLocked = selectedQuote ? !isEditableMonth(selectedQuote, monthLocks) : false;
  const selectedQuoteLockReason = selectedQuote ? monthLocks[selectedQuote.settlementMonth]?.reason : undefined;
  const locked = forceLockedState || selectedQuoteLocked;
  const lockDescription = '历史报价只读，新报价会作为新版本生效。';

  function scrollToCreateQuote() {
    createPanelRef.current?.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'start' });
  }

  function exportQuoteData() {
    void exportChannelQuoteWorkbook(currentQuotes, quoteData.quoteHistory);
  }

  if (statePage) {
    return statePage;
  }

  if (!canViewPage) {
    return (
      <ChannelQuoteShell>
        <NoPermissionState requiredPermission="quote.view" />
      </ChannelQuoteShell>
    );
  }

  if (resource.loading) {
    return (
      <ChannelQuoteShell>
        <div className="channel-quotes">
          <LoadingState label="正在加载店铺报价" skeleton={{ rows: 2, variant: 'detail' }} />
          <div className="channel-quotes__kpis">
            <LoadingState label="正在加载报价概览" skeleton={{ rows: 6, variant: 'kpi' }} />
          </div>
          <LoadingState label="正在加载报价列表" skeleton={{ rows: 8, variant: 'table' }} />
        </div>
      </ChannelQuoteShell>
    );
  }

  if (resource.error) {
    return (
      <ChannelQuoteShell>
        <ErrorState description={resource.error} errorCode="CHANNEL_QUOTE_API_ERROR" onRetry={() => setReloadToken((value) => value + 1)} />
      </ChannelQuoteShell>
    );
  }

  const titleMeta = locked ? (
    <div className="channel-quotes__meta-row">
      <StatusBadge status={locked ? '历史只读' : '校正中'} size="sm" />
      <InfoTooltip content={selectedQuoteLockReason ?? lockDescription} label="锁账说明" />
      <span className="ds-chip">报价单 / OA 暂不接入</span>
    </div>
  ) : undefined;

  return (
    <ChannelQuoteShell>
      <div className="channel-quotes">
        <PageHeader
          description="按货品查看各店铺当前价格版本；新版本覆盖旧版本，旧版本进入历史。"
          meta={titleMeta}
          primaryAction={{
            disabled: !canCreate || !canViewSalesUnits || !futureWriteApis || locked,
            disabledReason: !futureWriteApis
              ? futureWritesReadOnlyMessage
              : !canCreate
                ? writePermissionDisabledReason
                : !canViewSalesUnits
                  ? '新增报价需要货品查看权限，请联系系统管理员。'
                  : locked
                    ? selectedQuoteLockReason ?? lockDescription
                    : undefined,
            key: 'create',
            label: '新增报价',
            onClick: scrollToCreateQuote,
            variant: 'primary'
          }}
          secondaryActions={[
            {
              key: 'export',
              label: '导出',
              disabled: !canExport,
              disabledReason: !canExport ? writePermissionDisabledReason : undefined,
              onClick: exportQuoteData
            }
          ]}
          status={belowFloorQuotes.length > 0 ? '低于底价' : '已生效'}
          title="店铺报价管理"
        />

        {!futureWriteApis ? (
          <FeedbackNotice tone="info" title="当前为只读模式">{futureWritesReadOnlyMessage}</FeedbackNotice>
        ) : null}

        {futureWriteApis && canCreate && !canViewSalesUnits ? (
          <FeedbackNotice tone="warning" title="缺少关联数据权限">新增报价需要 salesUnit.view 权限，以便从货品主数据选择真实货品。</FeedbackNotice>
        ) : null}

        <div className="channel-quotes__panel">
          <SectionHeader description="大列表支持关键词、平台、店铺、货品、报价状态、低于底价和负责人筛选；点击报价查看版本历史。" title="店铺报价列表" />
          <SkuVersionSummary canViewSensitive={canViewSensitive} rows={currentQuotes} />
          <SkuVersionCoverage history={quoteData.quoteHistory} quotes={quoteData.quotes} />
          {belowFloorQuotes.length > 0 ? (
            <FeedbackNotice tone="warning" title="存在低于底价报价">{belowFloorQuotes.length} 条报价低于产品最低允许价，已在当前报价表中用高风险状态标记。</FeedbackNotice>
          ) : null}
          {locked ? (
            <FeedbackNotice tone="warning" title="历史报价已锁定">{selectedQuoteLockReason ?? lockDescription}</FeedbackNotice>
          ) : null}
          <CurrentQuoteTable
            canViewSensitive={canViewSensitive}
            filterOptions={filterOptions}
            filters={filters}
            onFilterChange={setFilters}
            onOpenQuote={setSelectedQuote}
            onSortChange={setQuoteSort}
            rows={currentQuotes}
            sort={quoteSort}
          />
        </div>

        <div ref={createPanelRef}>
          <QuoteWritePanel
            canCreate={canCreate && canViewSalesUnits && futureWriteApis}
            quotes={quoteData.quotes}
            salesUnits={salesUnits}
            onSaved={() => setReloadToken((value) => value + 1)}
          />
        </div>

        <div className="channel-quotes__panel">
          <SectionHeader description="规则来自达人佣金只读接口；未开放写能力时不提供新增或编辑入口。" title="达人佣金规则" />
          <InfluencerCommissionTable canViewSensitive={canViewSensitive} rows={quoteData.influencerCommissions} />
        </div>

        <div className="channel-quotes__panel">
          <SectionHeader description="按货品与店铺展示所有版本，验证新报价覆盖旧报价、旧报价失效且不物理删除。" title="报价历史" />
          <QuoteHistoryTable canViewSensitive={canViewSensitive} rows={quoteData.quoteHistory} />
        </div>

        <QuoteDrawer
          canViewSensitive={canViewSensitive}
          locked={selectedQuoteLocked || locked}
          onClose={() => setSelectedQuote(null)}
          quote={selectedQuote}
        />
      </div>
    </ChannelQuoteShell>
  );
}
