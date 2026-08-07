import { LabelList } from 'recharts';
import { trendTotalLabelText, type TrendTotalLabelEntry } from './salesTrendPresentation';

type TrendTotalLabelContentProps = TrendTotalLabelEntry & {
  x?: number | string;
  y?: number | string;
  width?: number | string;
  index?: number;
  format: (value: number) => string;
  metric: 'quantity' | 'amount';
};

/**
 * Vertical total label for crowded charts: every bar keeps its label, rotated -90° so
 * 12px-high text fits inside a narrow category slot without touching neighbours.
 */
export function VerticalTrendTotalLabel(props: TrendTotalLabelContentProps) {
  const { x, y, width, index = 0, format, metric } = props;
  const text = trendTotalLabelText(props, index, 1, format, metric);
  if (!text) return null;
  const centerX = Number(x ?? 0) + Number(width ?? 0) / 2;
  const anchorY = Number(y ?? 0) - 6;
  return (
    <text
      className="sales-volume__chart-total-label"
      fill="var(--color-text-secondary)"
      fontSize={12}
      textAnchor="end"
      transform={`rotate(-90 ${centerX} ${anchorY})`}
      x={centerX}
      y={anchorY}
    >
      {text}
    </text>
  );
}

export function TrendTotalLabelList({ format, metric, vertical }: { format: (value: number) => string; metric: 'quantity' | 'amount'; vertical: boolean }) {
  if (vertical) {
    return <LabelList content={<VerticalTrendTotalLabel format={format} metric={metric} />} position="top" />;
  }
  return <LabelList position="top" valueAccessor={(entry: TrendTotalLabelEntry, index: number) => trendTotalLabelText(entry, index, 1, format, metric)} />;
}
