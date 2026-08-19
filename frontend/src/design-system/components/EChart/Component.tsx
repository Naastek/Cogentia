import { useEffect, useRef } from 'react';
import * as echarts from 'echarts/core';
import { BarChart, LineChart, MapChart } from 'echarts/charts';
import { AriaComponent, DataZoomComponent, GridComponent, LegendComponent, TooltipComponent, VisualMapComponent } from 'echarts/components';
import { LabelLayout } from 'echarts/features';
import { SVGRenderer } from 'echarts/renderers';
import type { ChartClickEvent, EChartProps } from './types';
import { createColdWhiteTechTheme, preserveChartInteractionState, resolveChartTheme } from './theme';

echarts.use([AriaComponent, BarChart, DataZoomComponent, GridComponent, LabelLayout, LegendComponent, LineChart, MapChart, SVGRenderer, TooltipComponent, VisualMapComponent]);

export function EChart({ ariaLabel, attributes, className = '', height = 320, onClick, option }: EChartProps) {
  const nodeRef = useRef<HTMLDivElement>(null);
  const optionRef = useRef(option);
  const clickRef = useRef(onClick);
  optionRef.current = option;
  clickRef.current = onClick;

  useEffect(() => {
    const node = nodeRef.current;
    if (!node || navigator.userAgent.toLowerCase().includes('jsdom')) return;
    const chart = echarts.init(node, createColdWhiteTechTheme(resolveChartTheme(node)), { height: Math.max(node.clientHeight, height), renderer: 'svg', width: Math.max(node.clientWidth, 320) });
    const render = (currentOption?: Record<string, unknown>) => {
      const current = optionRef.current;
      const resolved = typeof current === 'function' ? current(resolveChartTheme(node)) : current;
      const next = { animationDuration: 240, aria: { enabled: true }, backgroundColor: 'transparent', ...resolved } as Record<string, unknown>;
      chart.setOption(currentOption ? preserveChartInteractionState(next, currentOption) : next, { notMerge: true });
    };
    const handleClick = (event: ChartClickEvent) => clickRef.current?.(event);
    const updateTheme = () => {
      const currentOption = chart.getOption() as Record<string, unknown>;
      chart.setTheme(createColdWhiteTechTheme(resolveChartTheme(node)), { silent: true });
      render(currentOption);
    };
    chart.on('click', handleClick);
    render();

    const resizeObserver = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => chart.resize({ height: Math.max(node.clientHeight, height), width: Math.max(node.clientWidth, 320) }));
    resizeObserver?.observe(node);
    const themeObserver = typeof MutationObserver === 'undefined' ? null : new MutationObserver(updateTheme);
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
    const resolved = typeof option === 'function' ? option(resolveChartTheme(node)) : option;
    chart.setOption({ animationDuration: 240, aria: { enabled: true }, backgroundColor: 'transparent', ...resolved }, { notMerge: true });
  }, [option]);

  return <div {...attributes} aria-label={ariaLabel} className={`ds-echart ${className}`.trim()} data-chart-theme="cold-white-tech" ref={nodeRef} role="img" style={{ height }} />;
}
