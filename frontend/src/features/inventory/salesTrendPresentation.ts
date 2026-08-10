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
  value?: number | string | ReadonlyArray<number | string>;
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
  const payloadValue = metric === 'amount' ? payload.amountCents : payload.quantity;
  const rawValue = payloadValue ?? (Array.isArray(entry.value) ? entry.value[0] : entry.value) ?? 0;
  const value = Number(rawValue);
  return format(value);
}

export function trendTotalLabelCollisionIndices({ availableHeight, availableWidth, samples, values }: { availableHeight: number; availableWidth: number; samples: string[]; values: number[] }) {
  if (availableHeight <= 0 || availableWidth <= 0 || values.length <= 1) return [];
  const maxValue = Math.max(1, ...values.map((value) => Math.max(0, value)));
  const slotWidth = availableWidth / values.length;
  const directLabels: Array<{ left: number; right: number; y: number }> = [];
  const collisions: number[] = [];
  values.forEach((value, index) => {
    const width = (samples[index]?.length ?? 0) * TREND_LABEL_CHAR_WIDTH + TREND_LABEL_HORIZONTAL_PADDING;
    const center = slotWidth * (index + 0.5);
    const candidate = {
      left: center - width / 2,
      right: center + width / 2,
      y: (1 - Math.max(0, value) / maxValue) * availableHeight
    };
    const overlaps = directLabels.some((label) => candidate.left < label.right && candidate.right > label.left && Math.abs(candidate.y - label.y) < 18);
    if (overlaps) collisions.push(index);
    else directLabels.push(candidate);
  });
  return collisions;
}

export function trendTotalLabelCalloutSampleStep({ availableWidth, categoryCount, laneCount, samples }: { availableWidth: number; categoryCount: number; laneCount: number; samples: string[] }) {
  if (availableWidth <= 0 || categoryCount <= 1 || laneCount <= 0) return 1;
  const slotWidth = availableWidth / categoryCount;
  const maxLabelWidth = Math.max(0, ...samples.map((sample) => sample.length * TREND_LABEL_CHAR_WIDTH + TREND_LABEL_HORIZONTAL_PADDING));
  return Math.max(1, Math.ceil(maxLabelWidth / (slotWidth * laneCount)));
}

function trendCalloutLane(index: number, laneCount: number) {
  const position = index % laneCount;
  const upperHalfStart = Math.ceil(laneCount / 2);
  return position % 2 === 0 ? position / 2 : upperHalfStart + (position - 1) / 2;
}

export function trendTotalLabelCalloutLayout({ calloutOrder, categoryCount, displayStep, index, laneCount, width, x, y }: { calloutOrder?: number; categoryCount: number; displayStep: number; index: number; laneCount: number; width: number; x: number; y: number }) {
  const barX = x + width / 2;
  const safeDisplayStep = Math.max(1, displayStep);
  const lane = trendCalloutLane(calloutOrder ?? Math.floor(index / safeDisplayStep), Math.max(1, laneCount));
  const first = index === 0;
  const last = index === Math.floor((categoryCount - 1) / safeDisplayStep) * safeDisplayStep;
  const labelX = barX + (first ? -4 : last ? 4 : index % 2 === 0 ? -3 : 3);
  return {
    barX,
    barY: y - 3,
    labelX,
    labelY: y - 24 - lane * 18,
    lane,
    textAnchor: first ? 'start' as const : last ? 'end' as const : 'middle' as const
  };
}
