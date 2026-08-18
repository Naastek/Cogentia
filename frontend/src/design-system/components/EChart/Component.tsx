import { useEffect, useRef } from 'react';
import * as echarts from 'echarts/core';
import { BarChart, LineChart, MapChart } from 'echarts/charts';
import { AriaComponent, DataZoomComponent, GridComponent, LegendComponent, TooltipComponent, VisualMapComponent } from 'echarts/components';
import { LabelLayout } from 'echarts/features';
import { SVGRenderer } from 'echarts/renderers';
import type { ChartClickEvent, ChartTheme, EChartProps } from './types';

echarts.use([AriaComponent, BarChart, DataZoomComponent, GridComponent, LabelLayout, LegendComponent, LineChart, MapChart, SVGRenderer, TooltipComponent, VisualMapComponent]);

function cssValue(style: CSSStyleDeclaration, name: string, fallback: string) {
  return style.getPropertyValue(name).trim() || fallback;
}

function resolveTheme(node: HTMLElement): ChartTheme {
  const style = getComputedStyle(node);
  const explicitTheme = document.documentElement.dataset.theme;
  const dark = explicitTheme === 'dark' || (!explicitTheme && window.matchMedia?.('(prefers-color-scheme: dark)').matches);
  return {
    background: cssValue(style, '--color-surface-overlay', '#ffffff'),
    border: cssValue(style, '--color-border-subtle', '#e5ebf0'),
    brand: cssValue(style, '--color-brand-primary', '#173b63'),
    categorical: dark
      ? ['#56B4E9', '#F0C674', '#6DD3B2', '#F19CC2', '#E69F00', '#8FD3FF', '#E5E7EB', '#FFEE77', '#A9D18E', '#FF9F80', '#B8A7EA', '#70D6C9']
      : ['#0072B2', '#D55E00', '#008765', '#A84683', '#A56300', '#176D94', '#332288', '#7A6810', '#3B7025', '#9C3D26', '#5D4AA8', '#16766C'],
    fontFamily: cssValue(style, '--font-family-sans', 'sans-serif'),
    numericFontFamily: cssValue(style, '--font-family-numeric', 'sans-serif'),
    palette: [
      cssValue(style, '--chart-map-5', '#173b63'),
      cssValue(style, '--chart-map-4', '#286090'),
      cssValue(style, '--chart-map-3', '#3e7fb1'),
      cssValue(style, '--chart-map-2', '#72a8cb'),
      cssValue(style, '--chart-map-1', '#b9d4e5'),
      cssValue(style, '--color-status-warning', '#a45b00'),
      cssValue(style, '--color-status-success', '#1f6f50'),
      cssValue(style, '--color-status-danger', '#a33a38')
    ],
    surface: cssValue(style, '--color-surface-overlay', '#ffffff'),
    text: cssValue(style, '--color-text-primary', '#1c232b'),
    textMuted: cssValue(style, '--color-text-secondary', '#5c626a'),
    textSubtle: cssValue(style, '--color-text-tertiary', '#7a8188')
  };
}

export function EChart({ ariaLabel, attributes, className = '', height = 320, onClick, option }: EChartProps) {
  const nodeRef = useRef<HTMLDivElement>(null);
  const optionRef = useRef(option);
  const clickRef = useRef(onClick);
  optionRef.current = option;
  clickRef.current = onClick;

  useEffect(() => {
    const node = nodeRef.current;
    if (!node || navigator.userAgent.toLowerCase().includes('jsdom')) return;
    const chart = echarts.init(node, undefined, { height: Math.max(node.clientHeight, height), renderer: 'svg', width: Math.max(node.clientWidth, 320) });
    const render = () => {
      const current = optionRef.current;
      const resolved = typeof current === 'function' ? current(resolveTheme(node)) : current;
      chart.setOption({ animationDuration: 240, aria: { enabled: true }, backgroundColor: 'transparent', ...resolved }, { notMerge: true });
    };
    const handleClick = (event: ChartClickEvent) => clickRef.current?.(event);
    chart.on('click', handleClick);
    render();

    const resizeObserver = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => chart.resize({ height: Math.max(node.clientHeight, height), width: Math.max(node.clientWidth, 320) }));
    resizeObserver?.observe(node);
    const themeObserver = typeof MutationObserver === 'undefined' ? null : new MutationObserver(render);
    themeObserver?.observe(document.documentElement, { attributeFilter: ['data-theme'], attributes: true });
    return () => {
      themeObserver?.disconnect();
      resizeObserver?.disconnect();
      chart.off('click', handleClick);
      chart.dispose();
    };
  }, [height]);

  useEffect(() => {
    const node = nodeRef.current;
    const chart = node ? echarts.getInstanceByDom(node) : undefined;
    if (!node || !chart) return;
    const resolved = typeof option === 'function' ? option(resolveTheme(node)) : option;
    chart.setOption({ animationDuration: 240, aria: { enabled: true }, backgroundColor: 'transparent', ...resolved }, { notMerge: true });
  }, [option]);

  return <div {...attributes} aria-label={ariaLabel} className={`ds-echart ${className}`.trim()} ref={nodeRef} role="img" style={{ height }} />;
}
