import { describe, expect, it, vi } from 'vitest';
import { createColdWhiteTechTheme, preserveChartInteractionState, resolveChartTheme } from './theme';

describe('cold-white technology ECharts theme', () => {
  it('resolves chart-specific tokens from the rendered design-system theme', () => {
    const values: Record<string, string> = {
      '--chart-accent': '#00A7C4',
      '--chart-axis': '#CCDDE8',
      '--chart-categorical-1': '#145F82',
      '--chart-gridline': '#EDF3F7',
      '--chart-primary': '#145F82',
      '--chart-tooltip-bg': '#FAFCFE',
      '--chart-tooltip-border': '#B5D4E5',
      '--chart-tooltip-shadow': 'rgba(20, 95, 130, 0.16)'
    };
    vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: (name: string) => values[name] ?? '' }));

    const theme = resolveChartTheme(document.createElement('div'));

    expect(theme).toMatchObject({
      accent: '#00A7C4',
      axis: '#CCDDE8',
      brand: '#145F82',
      gridline: '#EDF3F7',
      surface: '#FAFCFE',
      tooltipBorder: '#B5D4E5',
      tooltipShadow: 'rgba(20, 95, 130, 0.16)',
      tooltipText: '#1C232B'
    });
    expect(theme.categorical).toHaveLength(16);
    expect(theme.categorical[0]).toBe('#145F82');
    vi.unstubAllGlobals();
  });

  it('applies the shared visual language to axes, series, legends and tooltips', () => {
    const theme = resolveChartTheme(document.createElement('div'));
    const echartsTheme = createColdWhiteTechTheme(theme);

    expect(echartsTheme.color).toEqual(theme.categorical);
    expect(echartsTheme.bar.itemStyle.borderRadius).toEqual([4, 4, 0, 0]);
    expect(echartsTheme.categoryAxis.splitLine.lineStyle).toMatchObject({ color: theme.gridline, type: 'dashed' });
    expect(echartsTheme.line).toMatchObject({ smooth: 0.16, symbol: 'circle', symbolSize: 6 });
    expect(echartsTheme.tooltip).toMatchObject({
      backgroundColor: theme.surface,
      borderColor: theme.tooltipBorder,
      borderRadius: 8,
      shadowColor: theme.tooltipShadow
    });
  });

  it('preserves zoom, map roam and legend selection when the visual theme changes', () => {
    const next = preserveChartInteractionState({
      dataZoom: [{ end: 100, start: 50 }],
      legend: { selected: { 华东: true } },
      series: [{ name: '地域', type: 'map', zoom: 1 }]
    }, {
      dataZoom: [{ end: 86, start: 22 }],
      legend: [{ selected: { 华东: false } }],
      series: [{ center: [118, 31], name: '地域', type: 'map', zoom: 2.4 }]
    });

    expect(next.dataZoom).toEqual([{ end: 86, start: 22 }]);
    expect(next.legend).toEqual({ selected: { 华东: false } });
    expect(next.series).toEqual([{ center: [118, 31], name: '地域', type: 'map', zoom: 2.4 }]);
  });
});
