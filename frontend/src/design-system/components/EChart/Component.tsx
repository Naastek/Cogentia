import { useEffect, useRef } from 'react';
import { ZoomIn, ZoomOut } from '../../icons';
import * as echarts from 'echarts/core';
import { BarChart, LineChart, MapChart } from 'echarts/charts';
import { AriaComponent, DataZoomComponent, GridComponent, LegendComponent, MarkAreaComponent, TooltipComponent, VisualMapComponent } from 'echarts/components';
import { LabelLayout } from 'echarts/features';
import { SVGRenderer } from 'echarts/renderers';
import type { ChartAxisPointerEvent, ChartClickEvent, ChartMouseEvent, EChartProps } from './types';
import { connectChartMapRegistry } from './mapRegistry';
import { Button } from '../../primitives';
import { createColdWhiteTechTheme, preserveChartInteractionState, resolveChartTheme } from './theme';

echarts.use([AriaComponent, BarChart, DataZoomComponent, GridComponent, LabelLayout, LegendComponent, LineChart, MapChart, MarkAreaComponent, SVGRenderer, TooltipComponent, VisualMapComponent]);

connectChartMapRegistry(echarts.registerMap);

// Embedded charts leave the ordinary wheel to the page. Range sliders,
// pointer dragging and explicit zoom controls remain available.
function withPageScroll(option: Record<string, unknown>): Record<string, unknown> {
  if (!option.dataZoom) return option;
  const normalize = (zoom: unknown) => zoom && typeof zoom === 'object' && 'type' in zoom && zoom.type === 'inside'
    ? { ...zoom, zoomOnMouseWheel: false, moveOnMouseWheel: false }
    : zoom;
  return { ...option, dataZoom: Array.isArray(option.dataZoom) ? option.dataZoom.map(normalize) : normalize(option.dataZoom) };
}

function hasInsideZoom(option: Record<string, unknown>) {
  const entries = Array.isArray(option.dataZoom) ? option.dataZoom : [option.dataZoom];
  return entries.some((zoom) => zoom && typeof zoom === 'object' && zoom.type === 'inside');
}

function dataZoomRange(option: Record<string, unknown>) {
  const dataZoom = Array.isArray(option.dataZoom) ? option.dataZoom[0] : option.dataZoom;
  if (!dataZoom || typeof dataZoom !== 'object') return { end: 100, start: 0 };
  const { end, start } = dataZoom as { end?: unknown; start?: unknown };
  return {
    end: typeof end === 'number' ? end : 100,
    start: typeof start === 'number' ? start : 0
  };
}

export function EChart({ ariaLabel, attributes, className = '', height = 320, highlightedSeriesName = null, onAxisPointerUpdate, onClick, onGlobalOut, onMouseOut, onMouseOver, option, zoomControls = false }: EChartProps) {
  const nodeRef = useRef<HTMLDivElement>(null);
  const optionRef = useRef(option);
  const insideZoomRef = useRef(false);
  const axisPointerUpdateRef = useRef(onAxisPointerUpdate);
  const clickRef = useRef(onClick);
  const globalOutRef = useRef(onGlobalOut);
  const mouseOutRef = useRef(onMouseOut);
  const mouseOverRef = useRef(onMouseOver);
  optionRef.current = option;
  axisPointerUpdateRef.current = onAxisPointerUpdate;
  clickRef.current = onClick;
  globalOutRef.current = onGlobalOut;
  mouseOutRef.current = onMouseOut;
  mouseOverRef.current = onMouseOver;

  useEffect(() => {
    const node = nodeRef.current;
    if (!node || navigator.userAgent.toLowerCase().includes('jsdom')) return;
    // ECharts' shared inside-zoom controller consumes wheel events even when
    // zoomOnMouseWheel is false. Stop delivery before its nested renderer sees
    // the event; a passive listener preserves native scrolling and browser zoom.
    const preservePageWheel = (event: WheelEvent) => {
      if (insideZoomRef.current) event.stopPropagation();
    };
    node.addEventListener('wheel', preservePageWheel, { capture: true, passive: true });
    const chart = echarts.init(node, createColdWhiteTechTheme(resolveChartTheme(node)), { height: Math.max(node.clientHeight, height), renderer: 'svg', width: Math.max(node.clientWidth, 320) });
    const render = (currentOption?: Record<string, unknown>) => {
      const current = optionRef.current;
      const resolved = typeof current === 'function' ? current(resolveChartTheme(node)) : current;
      const next = { animationDuration: 240, aria: { enabled: true }, backgroundColor: 'transparent', ...resolved } as Record<string, unknown>;
      insideZoomRef.current = hasInsideZoom(next);
      chart.setOption(withPageScroll(currentOption ? preserveChartInteractionState(next, currentOption) : next), { notMerge: true });
    };
    const handleClick = (event: ChartClickEvent) => clickRef.current?.(event);
    const handleAxisPointerUpdate = (event: unknown) => axisPointerUpdateRef.current?.(event as ChartAxisPointerEvent);
    const handleGlobalOut = () => globalOutRef.current?.();
    const handleMouseOut = (event: unknown) => mouseOutRef.current?.(event as ChartMouseEvent);
    const handleMouseOver = (event: unknown) => mouseOverRef.current?.(event as ChartMouseEvent);
    const updateTheme = () => {
      const currentOption = chart.getOption() as Record<string, unknown>;
      chart.setTheme(createColdWhiteTechTheme(resolveChartTheme(node)), { silent: true });
      render(currentOption);
    };
    chart.on('click', handleClick);
    chart.on('updateAxisPointer', handleAxisPointerUpdate);
    chart.on('globalout', handleGlobalOut);
    chart.on('mouseout', handleMouseOut);
    chart.on('mouseover', handleMouseOver);
    render();

    const resizeObserver = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => chart.resize({ height: Math.max(node.clientHeight, height), width: Math.max(node.clientWidth, 320) }));
    resizeObserver?.observe(node);
    const themeObserver = typeof MutationObserver === 'undefined' ? null : new MutationObserver(updateTheme);
    themeObserver?.observe(document.documentElement, { attributeFilter: ['data-theme'], attributes: true });
    return () => {
      themeObserver?.disconnect();
      resizeObserver?.disconnect();
      chart.off('click', handleClick);
      chart.off('updateAxisPointer', handleAxisPointerUpdate);
      chart.off('globalout', handleGlobalOut);
      chart.off('mouseout', handleMouseOut);
      chart.off('mouseover', handleMouseOver);
      node.removeEventListener('wheel', preservePageWheel, { capture: true });
      chart.dispose();
    };
  }, [height]);

  useEffect(() => {
    const node = nodeRef.current;
    const chart = node ? echarts.getInstanceByDom(node) : undefined;
    if (!node || !chart) return;
    const resolved = typeof option === 'function' ? option(resolveChartTheme(node)) : option;
    insideZoomRef.current = hasInsideZoom(resolved);
    chart.setOption(withPageScroll({ animationDuration: 240, aria: { enabled: true }, backgroundColor: 'transparent', ...resolved }), { notMerge: true });
  }, [option]);

  useEffect(() => {
    const node = nodeRef.current;
    const chart = node ? echarts.getInstanceByDom(node) : undefined;
    if (!chart) return;
    chart.dispatchAction({ type: 'downplay' });
    if (highlightedSeriesName) chart.dispatchAction({ seriesName: highlightedSeriesName, type: 'highlight' });
  }, [highlightedSeriesName]);

  function adjustZoom(direction: 'in' | 'out') {
    const node = nodeRef.current;
    const chart = node ? echarts.getInstanceByDom(node) : undefined;
    if (!chart) return;
    const current = dataZoomRange(chart.getOption() as Record<string, unknown>);
    const width = Math.max(0, current.end - current.start);
    const delta = Math.max(2, width * 0.1);
    const start = direction === 'in' ? current.start + delta : current.start - delta;
    const end = direction === 'in' ? current.end - delta : current.end + delta;
    if (direction === 'in' && end - start < 4) return;
    chart.dispatchAction({
      dataZoomIndex: 0,
      end: Math.min(100, end),
      start: Math.max(0, start),
      type: 'dataZoom'
    });
  }

  return (
    <div className="ds-echart-shell">
      <div {...attributes} aria-label={ariaLabel} className={`ds-echart ${className}`.trim()} data-chart-theme="cold-white-tech" ref={nodeRef} role="img" style={{ height }} />
      {zoomControls ? (
        <div aria-label="时间范围缩放" className="ds-echart__zoom-controls" role="group">
          <Button aria-label="缩小时间范围" leadingIcon={<ZoomOut size={16} />} onClick={() => adjustZoom('out')} variant="ghost">缩小</Button>
          <Button aria-label="放大时间范围" leadingIcon={<ZoomIn size={16} />} onClick={() => adjustZoom('in')} variant="ghost">放大</Button>
        </div>
      ) : null}
    </div>
  );
}
