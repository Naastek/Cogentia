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
export type ChartAxisPointerEvent = { axesInfo?: Array<{ axisDim?: string; value?: number | string }>; dataIndex?: number };
export type ChartMouseEvent = { componentType?: string; dataIndex?: number; name?: string; seriesName?: string };

export type EChartProps = {
  ariaLabel: string;
  attributes?: Record<string, string | number>;
  className?: string;
  height?: number;
  highlightedSeriesName?: string | null;
  onAxisPointerUpdate?: (event: ChartAxisPointerEvent) => void;
  onClick?: (event: ChartClickEvent) => void;
  onGlobalOut?: () => void;
  onMouseOut?: (event: ChartMouseEvent) => void;
  onMouseOver?: (event: ChartMouseEvent) => void;
  option: ChartOption | ((theme: ChartTheme) => ChartOption);
  zoomControls?: boolean;
};
