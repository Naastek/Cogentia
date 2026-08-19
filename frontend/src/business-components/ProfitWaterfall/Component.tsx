import { useMemo } from 'react';
import { EChart, EmptyState, ErrorState, LoadingState } from '@ds';
import type { ChartClickEvent, ChartTheme } from '@ds';
import type { ProfitWaterfallProps, WaterfallStep } from './types';

function percentOfBase(step: WaterfallStep, base: number) {
  return base === 0 ? 0 : (step.value / base) * 100;
}

function waterfallRows(steps: WaterfallStep[]) {
  let running = 0;
  return steps.map((step) => {
    if (step.type === 'total' || step.type === 'subtotal') {
      running = step.value;
      return { base: 0, key: step.key, step, value: Math.abs(step.value) };
    }
    const delta = step.type === 'decrease' ? -Math.abs(step.value) : Math.abs(step.value);
    const next = running + delta;
    const row = { base: Math.min(running, next), key: step.key, step, value: Math.abs(delta) };
    running = next;
    return row;
  });
}

export function ProfitWaterfall({ steps, mode = 'amount', caliperNote = '店铺贡献利润为经营估算，≠ 财务净利润', loading, error, sensitive, onStepClick }: ProfitWaterfallProps) {
  const base = Math.abs(steps[0]?.value ?? 0);
  const rows = useMemo(() => waterfallRows(steps), [steps]);
  const option = useMemo(() => (theme: ChartTheme) => ({
    aria: { description: '利润构成瀑布图，展示收入、增加项、减少项与小计对利润的影响。', enabled: true },
    grid: { bottom: 36, left: 20, outerBoundsContain: 'axisLabel', outerBoundsMode: 'same', right: 24, top: 42 },
    tooltip: {
      backgroundColor: theme.surface,
      borderColor: theme.tooltipBorder,
      textStyle: { color: theme.tooltipText, fontFamily: theme.fontFamily },
      trigger: 'axis'
    },
    xAxis: { axisLabel: { color: theme.textMuted, interval: 0, overflow: 'truncate', width: 96 }, axisLine: { lineStyle: { color: theme.axis } }, axisTick: { show: false }, data: rows.map((row) => row.step.label), type: 'category' },
    yAxis: { axisLabel: { color: theme.textMuted, formatter: (value: number) => sensitive ? '••••' : mode === 'percent' ? `${value.toFixed(0)}%` : `¥${value.toLocaleString('zh-CN')}` }, axisLine: { show: false }, splitLine: { lineStyle: { color: theme.gridline } }, type: 'value' },
    series: [
      {
        data: rows.map((row) => ({ row, value: mode === 'percent' ? Math.abs(row.base / (base || 1) * 100) : Math.abs(row.base) })),
        itemStyle: { color: 'transparent' },
        silent: true,
        stack: 'waterfall',
        tooltip: { show: false },
        type: 'bar'
      },
      {
        barMaxWidth: 52,
        data: rows.map((row) => ({
          itemStyle: { color: row.step.type === 'decrease' ? theme.palette[7] : row.step.type === 'increase' ? theme.palette[6] : row.step.type === 'subtotal' ? theme.palette[1] : theme.brand },
          row,
          tooltip: { valueFormatter: () => mode === 'percent' ? `${percentOfBase(row.step, base).toFixed(1)}%` : sensitive ? '••••' : `¥${row.step.value.toLocaleString('zh-CN', { maximumFractionDigits: 2 })}` },
          value: mode === 'percent' ? Math.abs(percentOfBase(row.step, base)) : row.value
        })),
        label: {
          color: theme.text,
          formatter: ({ data }: { data: { row: typeof rows[number] } }) => mode === 'percent' ? `${percentOfBase(data.row.step, base).toFixed(1)}%` : sensitive ? '••••' : data.row.step.value.toLocaleString('zh-CN', { maximumFractionDigits: 2 }),
          fontFamily: theme.numericFontFamily,
          position: 'top',
          show: true
        },
        name: '利润变动',
        stack: 'waterfall',
        type: 'bar'
      }
    ]
  }), [base, mode, rows, sensitive]);

  if (loading) return <LoadingState label="正在加载利润瀑布" skeleton={{ rows: 1, variant: 'chart' }} />;
  if (error) return <ErrorState description={error} />;
  if (steps.length === 0) return <EmptyState title="暂无利润链路数据" />;

  return (
    <section className="bc-waterfall">
      <span className="ds-chip bc-waterfall__note">{caliperNote}</span>
      <EChart ariaLabel="利润构成瀑布图" className="bc-waterfall__chart" height={300} onClick={(event: ChartClickEvent) => {
        const row = typeof event.data === 'object' && event.data && 'row' in event.data ? (event.data.row as typeof rows[number]) : undefined;
        if (row) onStepClick?.(row.step);
      }} option={option} />
    </section>
  );
}
