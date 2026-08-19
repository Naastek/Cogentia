import type { EChartsCoreOption } from 'echarts/core';

export type ChartTheme = {
  accent: string;
  axis: string;
  background: string;
  border: string;
  brand: string;
  categorical: string[];
  fontFamily: string;
  gridline: string;
  numericFontFamily: string;
  palette: string[];
  surface: string;
  text: string;
  textMuted: string;
  textSubtle: string;
  tooltipBorder: string;
  tooltipShadow: string;
  tooltipText: string;
};

export type ChartOption = EChartsCoreOption;
export type ChartClickEvent = { data?: unknown; dataIndex?: number; name?: string; seriesName?: string };

export type EChartProps = {
  ariaLabel: string;
  attributes?: Record<string, string | number>;
  className?: string;
  height?: number;
  onClick?: (event: ChartClickEvent) => void;
  option: ChartOption | ((theme: ChartTheme) => ChartOption);
  zoomControls?: boolean;
};
