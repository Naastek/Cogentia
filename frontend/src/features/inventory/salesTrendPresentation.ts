type TrendTooltipItem = {
  name?: number | string;
  value?: number | string | ReadonlyArray<number | string>;
};

export const COLOR_VISION_ACCESSIBLE_SHOP_SERIES_COLORS = [
  '#332288',
  '#88CCEE',
  '#44AA99',
  '#117733',
  '#999933',
  '#DDCC77',
  '#CC6677',
  '#882255',
  '#AA4499',
  '#661100',
  '#6699CC',
  '#AA4466'
];

export function trendTooltipItemSortKey(item: TrendTooltipItem) {
  if (item.name === '销售金额') return Number.MAX_SAFE_INTEGER;
  const quantity = typeof item.value === 'number' || typeof item.value === 'string' ? Number(item.value) : 0;
  return Number.isFinite(quantity) ? -quantity : 0;
}

export type TrendTotalLabelEntry = {
  payload?: { quantity?: number; amountCents?: number };
};

const TREND_LABEL_CHAR_WIDTH = 8;
const TREND_LABEL_HORIZONTAL_PADDING = 8;

export function trendTotalLabelStep({ availableWidth, categoryCount, samples }: { availableWidth: number; categoryCount: number; samples: string[] }) {
  if (categoryCount <= 1 || availableWidth <= 0) return 1;
  const slotWidth = availableWidth / categoryCount;
  const maxLabelWidth = Math.max(0, ...samples.map((sample) => sample.length * TREND_LABEL_CHAR_WIDTH + TREND_LABEL_HORIZONTAL_PADDING));
  if (maxLabelWidth <= 0 || slotWidth >= maxLabelWidth) return 1;
  return Math.ceil(maxLabelWidth / slotWidth);
}

export function trendTotalLabelText(entry: TrendTotalLabelEntry, index: number, step: number, format: (value: number) => string, metric: 'quantity' | 'amount') {
  if (step > 1 && index % step !== 0) return '';
  const payload = entry.payload ?? {};
  const value = metric === 'amount' ? Number(payload.amountCents ?? 0) : Number(payload.quantity ?? 0);
  return format(value);
}

function trendCalloutLane(index: number, laneCount: number) {
  const position = index % laneCount;
  const upperHalfStart = Math.ceil(laneCount / 2);
  return position % 2 === 0 ? position / 2 : upperHalfStart + (position - 1) / 2;
}

export function trendTotalLabelCalloutLayout({ categoryCount, displayStep, index, laneCount, width, x, y }: { categoryCount: number; displayStep: number; index: number; laneCount: number; width: number; x: number; y: number }) {
  const barX = x + width / 2;
  const safeDisplayStep = Math.max(1, displayStep);
  const lane = trendCalloutLane(Math.floor(index / safeDisplayStep), Math.max(1, laneCount));
  const first = index === 0;
  const last = index === Math.floor((categoryCount - 1) / safeDisplayStep) * safeDisplayStep;
  const labelX = barX + (first ? -4 : last ? 4 : index % 2 === 0 ? -3 : 3);
  return {
    barX,
    barY: y - 3,
    labelX,
    labelY: y - 14 - lane * 18,
    lane,
    textAnchor: first ? 'start' as const : last ? 'end' as const : 'middle' as const
  };
}
