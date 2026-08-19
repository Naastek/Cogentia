import type { ChartTheme } from './types';

function cssValue(style: CSSStyleDeclaration, name: string, fallback: string) {
  return style.getPropertyValue(name).trim() || fallback;
}

export function resolveChartTheme(node: HTMLElement): ChartTheme {
  const style = getComputedStyle(node);
  return {
    accent: cssValue(style, '--chart-accent', '#0891B2'),
    axis: cssValue(style, '--chart-axis', '#C8D8E5'),
    background: 'transparent',
    border: cssValue(style, '--chart-gridline', '#E8F0F6'),
    brand: cssValue(style, '--chart-primary', '#176D94'),
    categorical: Array.from({ length: 16 }, (_, index) => cssValue(style, `--chart-categorical-${index + 1}`, '#176D94')),
    fontFamily: cssValue(style, '--font-family-sans', 'sans-serif'),
    gridline: cssValue(style, '--chart-gridline', '#E8F0F6'),
    numericFontFamily: cssValue(style, '--font-family-numeric', 'sans-serif'),
    palette: [
      cssValue(style, '--chart-map-5', '#155E75'),
      cssValue(style, '--chart-map-4', '#0E7490'),
      cssValue(style, '--chart-map-3', '#0891B2'),
      cssValue(style, '--chart-map-2', '#67E8F9'),
      cssValue(style, '--chart-map-1', '#CFFAFE'),
      cssValue(style, '--color-status-warning-dot', '#F97316'),
      cssValue(style, '--color-status-success-dot', '#0F9F6E'),
      cssValue(style, '--color-status-danger-dot', '#DC2626')
    ],
    surface: cssValue(style, '--chart-tooltip-bg', '#F8FBFE'),
    text: cssValue(style, '--color-text-primary', '#1C232B'),
    textMuted: cssValue(style, '--chart-label', '#5C626A'),
    textSubtle: cssValue(style, '--color-text-tertiary', '#646970'),
    tooltipBorder: cssValue(style, '--chart-tooltip-border', '#B8D2E3'),
    tooltipShadow: cssValue(style, '--chart-tooltip-shadow', 'rgba(23, 109, 148, 0.16)'),
    tooltipText: cssValue(style, '--chart-tooltip-text', '#1C232B')
  };
}

export function createColdWhiteTechTheme(theme: ChartTheme) {
  const axis = {
    axisLabel: { color: theme.textMuted, fontFamily: theme.fontFamily },
    axisLine: { lineStyle: { color: theme.axis } },
    axisTick: { lineStyle: { color: theme.axis } },
    nameTextStyle: { color: theme.textMuted, fontFamily: theme.fontFamily },
    splitLine: { lineStyle: { color: theme.gridline, type: 'dashed' } },
    splitArea: { areaStyle: { color: ['transparent'] } }
  };
  return {
    backgroundColor: 'transparent',
    bar: { itemStyle: { borderRadius: [4, 4, 0, 0] } },
    categoryAxis: axis,
    color: theme.categorical,
    dataZoom: {
      dataBackground: { areaStyle: { color: theme.gridline }, lineStyle: { color: theme.axis } },
      fillerColor: `${theme.accent}1F`,
      handleStyle: { borderColor: theme.accent, color: theme.surface },
      moveHandleStyle: { color: theme.accent },
      selectedDataBackground: { areaStyle: { color: `${theme.accent}26` }, lineStyle: { color: theme.accent } },
      textStyle: { color: theme.textSubtle, fontFamily: theme.numericFontFamily }
    },
    legend: {
      itemGap: 16,
      itemHeight: 8,
      itemWidth: 16,
      textStyle: { color: theme.textMuted, fontFamily: theme.fontFamily }
    },
    line: {
      itemStyle: { borderColor: theme.surface, borderWidth: 2 },
      lineStyle: { width: 2.5 },
      smooth: 0.16,
      symbol: 'circle',
      symbolSize: 6
    },
    logAxis: axis,
    radar: {
      axisLine: { lineStyle: { color: theme.axis } },
      name: { textStyle: { color: theme.textMuted, fontFamily: theme.fontFamily } },
      splitArea: { areaStyle: { color: ['transparent', `${theme.accent}08`] } },
      splitLine: { lineStyle: { color: theme.gridline } }
    },
    textStyle: { color: theme.text, fontFamily: theme.fontFamily },
    timeAxis: axis,
    title: {
      subtextStyle: { color: theme.textSubtle, fontFamily: theme.fontFamily },
      textStyle: { color: theme.text, fontFamily: theme.fontFamily, fontWeight: 600 }
    },
    tooltip: {
      axisPointer: { lineStyle: { color: theme.accent, width: 1 }, shadowStyle: { color: `${theme.accent}12` } },
      backgroundColor: theme.surface,
      borderColor: theme.tooltipBorder,
      borderRadius: 8,
      borderWidth: 1,
      padding: [10, 12],
      shadowBlur: 18,
      shadowColor: theme.tooltipShadow,
      shadowOffsetY: 6,
      textStyle: { color: theme.tooltipText, fontFamily: theme.fontFamily }
    },
    valueAxis: axis,
    visualMap: { textStyle: { color: theme.textMuted, fontFamily: theme.fontFamily } }
  };
}

type ChartOptionRecord = Record<string, unknown>;

function optionRecords(value: unknown) {
  if (Array.isArray(value)) return value.filter((item): item is ChartOptionRecord => typeof item === 'object' && item !== null);
  return typeof value === 'object' && value !== null ? [value as ChartOptionRecord] : [];
}

function preserveFields(nextValue: unknown, currentValue: unknown, fields: string[]) {
  const nextItems = optionRecords(nextValue);
  const currentItems = optionRecords(currentValue);
  if (nextItems.length === 0 || currentItems.length === 0) return nextValue;
  const merged = nextItems.map((item, index) => {
    const current = currentItems.find((candidate) =>
      (item.id != null && candidate.id === item.id)
      || (item.name != null && candidate.name === item.name)
    ) ?? currentItems[index];
    if (!current) return item;
    const preserved = Object.fromEntries(fields.flatMap((field) => current[field] == null ? [] : [[field, current[field]]]));
    return { ...item, ...preserved };
  });
  return Array.isArray(nextValue) ? merged : merged[0];
}

export function preserveChartInteractionState(nextOption: ChartOptionRecord, currentOption: ChartOptionRecord) {
  return {
    ...nextOption,
    dataZoom: preserveFields(nextOption.dataZoom, currentOption.dataZoom, ['start', 'end', 'startValue', 'endValue']),
    legend: preserveFields(nextOption.legend, currentOption.legend, ['selected', 'scrollDataIndex']),
    series: preserveFields(nextOption.series, currentOption.series, ['center', 'zoom', 'selectedMap'])
  };
}
