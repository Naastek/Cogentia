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
const TREND_LABEL_HORIZONTAL_GAP = 8;
const TREND_LABEL_LINE_HEIGHT = 16;

type TrendLabelBox = { bottom: number; left: number; right: number; top: number };

export type TrendTotalLabelPlan = {
  calloutIndices: number[];
  calloutLanes: Record<number, number>;
  collisionIndices: number[];
  directIndices: number[];
  laneCount: number;
};

function trendLabelWidth(sample: string) {
  return sample.length * TREND_LABEL_CHAR_WIDTH + TREND_LABEL_HORIZONTAL_PADDING;
}

function boxesOverlap(left: TrendLabelBox, right: TrendLabelBox) {
  return left.left < right.right + TREND_LABEL_HORIZONTAL_GAP
    && left.right + TREND_LABEL_HORIZONTAL_GAP > right.left
    && left.top < right.bottom + 2
    && left.bottom + 2 > right.top;
}

function trendPriorityIndices(values: number[]) {
  if (values.length === 0) return [];
  const positiveValues = values.map((value, index) => ({ index, value })).filter((entry) => entry.value > 0);
  const maxIndex = values.indexOf(Math.max(...values));
  const minIndex = positiveValues.length > 0
    ? positiveValues.reduce((current, entry) => entry.value < current.value ? entry : current).index
    : values.indexOf(Math.min(...values));
  const localExtrema = values
    .map((value, index) => ({
      index,
      prominence: index > 0 && index < values.length - 1
        && ((value > values[index - 1]! && value > values[index + 1]!) || (value < values[index - 1]! && value < values[index + 1]!))
        ? Math.abs(value - values[index - 1]!) + Math.abs(value - values[index + 1]!)
        : -1
    }))
    .filter((entry) => entry.prominence >= 0)
    .sort((left, right) => right.prominence - left.prominence)
    .map((entry) => entry.index);
  const selected = Array.from(new Set([values.length - 1, maxIndex, minIndex, 0, ...localExtrema]));
  const remaining = new Set(values.map((_, index) => index).filter((index) => !selected.includes(index)));
  while (remaining.size > 0) {
    let next = -1;
    let bestDistance = -1;
    for (const index of remaining) {
      const distance = Math.min(...selected.map((selectedIndex) => Math.abs(index - selectedIndex)));
      if (distance > bestDistance || (distance === bestDistance && index > next)) {
        next = index;
        bestDistance = distance;
      }
    }
    selected.push(next);
    remaining.delete(next);
  }
  return selected;
}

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
  const directLabels: TrendLabelBox[] = [];
  const directIndices: number[] = [];
  for (const index of trendPriorityIndices(values)) {
    const value = values[index] ?? 0;
    const width = trendLabelWidth(samples[index] ?? '');
    const center = slotWidth * (index + 0.5);
    const baseline = (1 - Math.max(0, value) / maxValue) * availableHeight;
    const candidate = {
      bottom: baseline + 2,
      left: center - width / 2,
      right: center + width / 2,
      top: baseline - TREND_LABEL_LINE_HEIGHT
    };
    if (!directLabels.some((label) => boxesOverlap(candidate, label))) {
      directLabels.push(candidate);
      directIndices.push(index);
    }
  }
  return values.map((_, index) => index).filter((index) => !directIndices.includes(index));
}

export function trendTotalLabelCalloutSampleStep({ availableWidth, categoryCount, laneCount, samples }: { availableWidth: number; categoryCount: number; laneCount: number; samples: string[] }) {
  if (availableWidth <= 0 || categoryCount <= 1 || laneCount <= 0) return 1;
  const slotWidth = availableWidth / categoryCount;
  const maxLabelWidth = Math.max(0, ...samples.map((sample) => sample.length * TREND_LABEL_CHAR_WIDTH + TREND_LABEL_HORIZONTAL_PADDING));
  return Math.max(1, Math.ceil(maxLabelWidth / (slotWidth * laneCount)));
}

export function trendTotalLabelPlan({ availableHeight, availableWidth, samples, values }: { availableHeight: number; availableWidth: number; samples: string[]; values: number[] }): TrendTotalLabelPlan {
  if (values.length === 0) {
    return { calloutIndices: [], calloutLanes: {}, collisionIndices: [], directIndices: [], laneCount: 1 };
  }
  if (availableHeight <= 0 || availableWidth <= 0) {
    const directIndices = trendPriorityIndices(values).slice(0, Math.min(4, values.length)).sort((left, right) => left - right);
    const collisionIndices = values.map((_, index) => index).filter((index) => !directIndices.includes(index));
    return { calloutIndices: [], calloutLanes: {}, collisionIndices, directIndices, laneCount: 1 };
  }
  const collisionIndices = trendTotalLabelCollisionIndices({ availableHeight, availableWidth, samples, values });
  const directIndices = values.map((_, index) => index).filter((index) => !collisionIndices.includes(index));
  if (collisionIndices.length === 0 || availableWidth <= 0) {
    return { calloutIndices: [], calloutLanes: {}, collisionIndices, directIndices, laneCount: 1 };
  }

  const laneCount = collisionIndices.length > 12 && availableWidth >= 720 ? 3 : 2;
  const maxLabelWidth = Math.max(1, ...samples.map(trendLabelWidth));
  const priorityIndices = trendPriorityIndices(values);
  const requiredCollisionIndices = priorityIndices.slice(0, 4).filter((index) => collisionIndices.includes(index));
  const visibleBudget = Math.max(
    directIndices.length + requiredCollisionIndices.length,
    Math.floor((availableWidth / (maxLabelWidth + TREND_LABEL_HORIZONTAL_GAP)) * 1.35)
  );
  const calloutBudget = Math.max(requiredCollisionIndices.length, visibleBudget - directIndices.length);
  const laneBoxes = Array.from({ length: laneCount }, () => [] as TrendLabelBox[]);
  const calloutLanes: Record<number, number> = {};
  const calloutIndices: number[] = [];
  const slotWidth = availableWidth / values.length;

  for (const index of priorityIndices.filter((candidate) => collisionIndices.includes(candidate))) {
    if (calloutIndices.length >= calloutBudget) break;
    const width = trendLabelWidth(samples[index] ?? '');
    const center = Math.min(availableWidth - width / 2, Math.max(width / 2, slotWidth * (index + 0.5)));
    const candidate = { bottom: TREND_LABEL_LINE_HEIGHT, left: center - width / 2, right: center + width / 2, top: 0 };
    const availableLane = laneBoxes
      .map((boxes, lane) => ({ boxes, lane }))
      .filter(({ boxes }) => !boxes.some((box) => boxesOverlap(candidate, box)))
      .sort((left, right) => left.boxes.length - right.boxes.length || left.lane - right.lane)[0];
    if (!availableLane) continue;
    availableLane.boxes.push(candidate);
    calloutIndices.push(index);
    calloutLanes[index] = availableLane.lane;
  }

  calloutIndices.sort((left, right) => left - right);
  return { calloutIndices, calloutLanes, collisionIndices, directIndices, laneCount };
}

function trendCalloutLane(index: number, laneCount: number) {
  const position = index % laneCount;
  const upperHalfStart = Math.ceil(laneCount / 2);
  return position % 2 === 0 ? position / 2 : upperHalfStart + (position - 1) / 2;
}

export function trendTotalLabelCalloutLayout({ calloutOrder, calloutTop = 0, categoryCount, displayStep, index, lane: assignedLane, laneCount, width, x, y }: { calloutOrder?: number; calloutTop?: number; categoryCount: number; displayStep: number; index: number; lane?: number; laneCount: number; width: number; x: number; y: number }) {
  const barX = x + width / 2;
  const safeDisplayStep = Math.max(1, displayStep);
  const lane = assignedLane ?? trendCalloutLane(calloutOrder ?? Math.floor(index / safeDisplayStep), Math.max(1, laneCount));
  const first = index === 0;
  const last = index === Math.floor((categoryCount - 1) / safeDisplayStep) * safeDisplayStep;
  const labelX = barX + (first ? -4 : last ? 4 : index % 2 === 0 ? -3 : 3);
  return {
    barX,
    barY: y - 3,
    labelX,
    labelY: calloutTop + 14 + lane * 18,
    lane,
    textAnchor: first ? 'start' as const : last ? 'end' as const : 'middle' as const
  };
}
