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
