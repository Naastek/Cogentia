import { LabelList } from 'recharts';
import { trendTotalLabelCalloutLayout, trendTotalLabelText, type TrendTotalLabelEntry } from './salesTrendPresentation';

type TrendTotalLabelContentProps = TrendTotalLabelEntry & {
  x?: number | string;
  y?: number | string;
  width?: number | string;
  index?: number;
  format: (value: number) => string;
  metric: 'quantity' | 'amount';
  categoryCount: number;
  laneCount: number;
  labelStep: number;
};

export function CalloutTrendTotalLabel(props: TrendTotalLabelContentProps) {
  const { x, y, width, index = 0, format, metric, categoryCount, laneCount, labelStep } = props;
  const text = trendTotalLabelText(props, index, labelStep, format, metric);
  if (!text) return null;
  const layout = trendTotalLabelCalloutLayout({
    categoryCount,
    displayStep: labelStep,
    index,
    laneCount,
    width: Number(width ?? 0),
    x: Number(x ?? 0),
    y: Number(y ?? 0)
  });
  return (
    <g className="sales-volume__chart-total-callout">
      <path className="sales-volume__chart-total-leader" d={`M ${layout.barX} ${layout.barY} L ${layout.labelX} ${layout.labelY + 4}`} fill="none" />
      <text className="sales-volume__chart-total-label" fill="var(--color-text-secondary)" fontSize={12} textAnchor={layout.textAnchor} x={layout.labelX} y={layout.labelY}>{text}</text>
    </g>
  );
}

export function TrendTotalLabelList({ callout, categoryCount, format, labelStep, laneCount, metric }: { callout: boolean; categoryCount: number; format: (value: number) => string; labelStep: number; laneCount: number; metric: 'quantity' | 'amount' }) {
  if (callout) {
    return <LabelList content={<CalloutTrendTotalLabel categoryCount={categoryCount} format={format} labelStep={labelStep} laneCount={laneCount} metric={metric} />} position="top" />;
  }
  return <LabelList position="top" valueAccessor={(entry: TrendTotalLabelEntry, index: number) => trendTotalLabelText(entry, index, 1, format, metric)} />;
}
