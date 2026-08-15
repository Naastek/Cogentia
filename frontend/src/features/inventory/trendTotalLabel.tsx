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
  calloutIndices: number[];
  calloutLanes: Record<number, number>;
  collisionIndices: number[];
};

export function CalloutTrendTotalLabel(props: TrendTotalLabelContentProps) {
  const { x, y, width, index = 0, format, metric, categoryCount, laneCount, labelStep, calloutIndices, calloutLanes, collisionIndices } = props;
  const text = trendTotalLabelText(props, index, labelStep, format, metric);
  if (!text) return null;
  const barX = Number(x ?? 0) + Number(width ?? 0) / 2;
  if (!collisionIndices.includes(index)) {
    return <text className="sales-volume__chart-total-label" fill="var(--color-text-secondary)" fontSize={12} textAnchor="middle" x={barX} y={Number(y ?? 0) - 6}>{text}</text>;
  }
  if (!calloutIndices.includes(index)) return null;
  const layout = trendTotalLabelCalloutLayout({
    calloutOrder: calloutIndices.indexOf(index),
    categoryCount,
    displayStep: labelStep,
    index,
    lane: calloutLanes[index],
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

export function TrendTotalLabelList({ calloutIndices = [], calloutLanes = {}, categoryCount, collisionIndices = calloutIndices, format, labelStep = 1, laneCount = 1, metric }: { calloutIndices?: number[]; calloutLanes?: Record<number, number>; categoryCount: number; collisionIndices?: number[]; format: (value: number) => string; labelStep?: number; laneCount?: number; metric: 'quantity' | 'amount' }) {
  return <LabelList content={<CalloutTrendTotalLabel calloutIndices={calloutIndices} calloutLanes={calloutLanes} categoryCount={categoryCount} collisionIndices={collisionIndices} format={format} labelStep={labelStep} laneCount={laneCount} metric={metric} />} position="top" />;
}
