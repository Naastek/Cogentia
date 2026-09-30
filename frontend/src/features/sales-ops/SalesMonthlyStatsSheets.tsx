import { useMemo, useState } from 'react';
import { DataTable, MoneyText, SegmentedControl, type Column } from '@ds';
import type { SalesMonthlyStatsSheet } from '../../api/services/salesMonthlyStats';

export interface MergedSheetCategory extends Record<string, unknown> {
  categoryName: string;
  sheetCount: number;
  sheetNamesText: string;
  quantity: string;
  amount: string;
  percentage: string;
}

const AMOUNT_FACTOR = 1_000_000n;

function parseToMicros(value: unknown): bigint {
  if (value == null) return 0n;
  const raw = String(value).trim().replace(/,/g, '');
  if (!raw) return 0n;
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(raw);
  if (!match) return 0n;
  const sign = match[1] === '-' ? -1n : 1n;
  const whole = BigInt(match[2] ?? '0');
  const fractionDigits = (match[3] ?? '').slice(0, 6).padEnd(6, '0');
  return sign * (whole * AMOUNT_FACTOR + BigInt(fractionDigits));
}

function formatMicros(micros: bigint, grouped = true): string {
  const negative = micros < 0n;
  const absolute = negative ? -micros : micros;
  const whole = absolute / AMOUNT_FACTOR;
  const fraction = absolute % AMOUNT_FACTOR;
  const wholeText = grouped
    ? whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')
    : whole.toString();
  const fractionText = fraction.toString().padStart(6, '0').replace(/0+$/, '');
  const unsigned = fractionText ? `${wholeText}.${fractionText}` : wholeText;
  return negative ? `-${unsigned}` : unsigned;
}

function normalizeCategoryName(name: string): string {
  let cleaned = name.trim();
  cleaned = cleaned.replace(/[（(][^）)]*[）)]/g, '');
  cleaned = cleaned.replace(/【[^】]*】/g, '').replace(/\[[^\]]*\]/g, '');
  cleaned = cleaned.replace(/(?:试喝装|试喝|试饮|试用装|试吃装|赠品|礼盒装|礼盒|盒装|罐装|袋装|箱装|散装|常规装|单瓶|多规格|条装|支装|小包装|测试|样品|装)$/g, '');
  cleaned = cleaned.replace(/[-_/\s]+$/, '').trim();
  return cleaned || name.trim();
}

const detailColumns: Array<Column<SalesMonthlyStatsSheet>> = [
  { key: 'sheetName', title: '工作表名称', minWidth: 180 },
  {
    key: 'quantity',
    title: '销售数量',
    width: 140,
    align: 'right',
    render: (row) => formatMicros(parseToMicros(row.quantity))
  },
  {
    key: 'amount',
    title: '销售金额',
    width: 160,
    align: 'right',
    render: (row) => <MoneyText value={row.amount} />
  }
];

const mergedColumns: Array<Column<MergedSheetCategory>> = [
  { key: 'categoryName', title: '同类商品 / 规格合并', minWidth: 180 },
  {
    key: 'sheetNamesText',
    title: '包含工作表',
    minWidth: 200,
    render: (row) => (
      <span title={row.sheetNamesText}>
        {row.sheetNamesText} ({row.sheetCount}个表)
      </span>
    )
  },
  {
    key: 'quantity',
    title: '合计数量',
    width: 140,
    align: 'right',
    render: (row) => formatMicros(parseToMicros(row.quantity))
  },
  {
    key: 'amount',
    title: '合计金额',
    width: 160,
    align: 'right',
    render: (row) => <MoneyText value={row.amount} />
  },
  {
    key: 'percentage',
    title: '金额占比',
    width: 110,
    align: 'right',
    render: (row) => row.percentage
  }
];

export function SalesMonthlyStatsSheetOrder({
  sheets,
  grossAmount,
  totalQuantity: totalQuantityProp,
  emptyDescription,
  preferenceKey
}: {
  sheets: SalesMonthlyStatsSheet[];
  grossAmount: string;
  totalQuantity?: string;
  emptyDescription: string;
  preferenceKey: string;
}) {
  const [viewMode, setViewMode] = useState<'detail' | 'merged'>('detail');

  const grossMicros = useMemo(() => parseToMicros(grossAmount), [grossAmount]);

  const totalQuantity = useMemo(() => {
    if (totalQuantityProp !== undefined) return totalQuantityProp;
    const sumMicros = sheets.reduce((sum, s) => sum + parseToMicros(s.quantity), 0n);
    return formatMicros(sumMicros);
  }, [sheets, totalQuantityProp]);

  const mergedRows = useMemo<MergedSheetCategory[]>(() => {
    const groups = new Map<string, { sheets: SalesMonthlyStatsSheet[]; quantityMicros: bigint; amountMicros: bigint }>();
    for (const sheet of sheets) {
      const category = normalizeCategoryName(sheet.sheetName);
      const existing = groups.get(category) ?? { sheets: [], quantityMicros: 0n, amountMicros: 0n };
      existing.sheets.push(sheet);
      existing.quantityMicros += parseToMicros(sheet.quantity);
      existing.amountMicros += parseToMicros(sheet.amount);
      groups.set(category, existing);
    }
    return Array.from(groups.entries()).map(([categoryName, data]) => {
      const pct = grossMicros > 0n
        ? `${((Number(data.amountMicros) / Number(grossMicros)) * 100).toFixed(1)}%`
        : '0.0%';
      return {
        categoryName,
        sheetCount: data.sheets.length,
        sheetNamesText: data.sheets.map((s) => s.sheetName).join('、'),
        quantity: formatMicros(data.quantityMicros),
        amount: formatMicros(data.amountMicros),
        percentage: pct
      };
    });
  }, [sheets, grossMicros]);

  const roundedCents = (value: string) => {
    const micros = parseToMicros(value);
    return (micros < 0n ? -1n : 1n) * ((micros < 0n ? -micros : micros) + 5_000n) / 10_000n;
  };
  const visibleRows = viewMode === 'detail' ? sheets : mergedRows;
  const hasRoundingDifference = visibleRows.reduce((sum, row) => sum + parseToMicros(row.amount), 0n) === grossMicros
    && visibleRows.reduce((sum, row) => sum + roundedCents(row.amount), 0n) !== roundedCents(grossAmount);

  return (
    <div className="sales-monthly-stats__order">
      <div className="sales-monthly-stats__order-controls">
        <SegmentedControl
          ariaLabel="工作表展示模式"
          onValueChange={(val) => setViewMode(val as 'detail' | 'merged')}
          options={[
            { value: 'detail', label: `工作表 (${sheets.length})` },
            { value: 'merged', label: `合并同类项 (${mergedRows.length})` }
          ]}
          value={viewMode}
        />
        {viewMode === 'merged' ? (
          <span className="sales-monthly-stats__order-hint">按名称及规格归类，可切回工作表核对。</span>
        ) : null}
      </div>

      {viewMode === 'detail' ? (
        <DataTable
          columns={detailColumns}
          density="compact"
          emptyState={{ title: '没有可用工作表', description: emptyDescription }}
          fit="fill"
          preferenceKey={`${preferenceKey}.detail`}
          rowKey="sheetName"
          rows={sheets}
          toolbar={{
            export: { scope: `${preferenceKey}.detail` }
          }}
        />
      ) : (
        <DataTable
          columns={mergedColumns}
          density="compact"
          emptyState={{ title: '没有同类项数据', description: emptyDescription }}
          fit="fill"
          preferenceKey={`${preferenceKey}.merged`}
          rowKey="categoryName"
          rows={mergedRows}
          toolbar={{
            export: { scope: `${preferenceKey}.merged` }
          }}
        />
      )}

      <div className="sales-monthly-stats__order-total">
        <span>合计</span>
        <div className="sales-monthly-stats__order-total-values">
          <span>数量: <strong>{totalQuantity}</strong></span>
          <span>金额: <strong><MoneyText value={grossAmount} /></strong></span>
        </div>
      </div>
      {hasRoundingDifference ? <span className="sales-monthly-stats__order-hint">金额显示四舍五入到分，合计按原始金额计算。</span> : null}
    </div>
  );
}
