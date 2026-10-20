import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EChart } from './Component';

const chartMock = vi.hoisted(() => ({
  dispatchAction: vi.fn(),
  dispose: vi.fn(),
  getOption: vi.fn(() => ({ dataZoom: [{ end: 80, start: 20 }], series: [{ name: '销量' }] })),
  off: vi.fn(),
  on: vi.fn(),
  resize: vi.fn(),
  setOption: vi.fn(),
  setTheme: vi.fn()
}));
const echartsMock = vi.hoisted(() => ({ getInstanceByDom: vi.fn(() => chartMock), init: vi.fn(() => chartMock), registerMap: vi.fn(), use: vi.fn() }));

vi.mock('echarts/core', () => echartsMock);
vi.mock('echarts/charts', () => ({ BarChart: {}, LineChart: {}, MapChart: {} }));
vi.mock('echarts/components', () => ({ AriaComponent: {}, DataZoomComponent: {}, GridComponent: {}, LegendComponent: {}, MarkAreaComponent: {}, TooltipComponent: {}, VisualMapComponent: {} }));
vi.mock('echarts/features', () => ({ LabelLayout: {} }));
vi.mock('echarts/renderers', () => ({ SVGRenderer: {} }));

describe('EChart theme lifecycle', () => {
  afterEach(() => {
    cleanup();
    document.documentElement.removeAttribute('data-theme');
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  it('preserves page wheel scrolling on initial render, updates and theme changes', async () => {
    vi.stubGlobal('navigator', { userAgent: 'browser-test' });
    vi.stubGlobal('ResizeObserver', class { disconnect() {} observe() {} });
    vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: () => '' }));
    const option = { dataZoom: [{ type: 'inside', start: 20, end: 80 }, { type: 'slider' }], series: [] };
    const { rerender } = render(<EChart ariaLabel="销售趋势" option={option} />);
    const expected = expect.objectContaining({ dataZoom: [expect.objectContaining({ type: 'inside', zoomOnMouseWheel: false, moveOnMouseWheel: false }), { type: 'slider' }] });
    expect(chartMock.setOption).toHaveBeenLastCalledWith(expected, { notMerge: true });
    rerender(<EChart ariaLabel="销售趋势" option={{ ...option }} />);
    expect(chartMock.setOption).toHaveBeenLastCalledWith(expected, { notMerge: true });
    document.documentElement.dataset.theme = 'dark';
    await waitFor(() => expect(chartMock.setTheme).toHaveBeenCalled());
    expect(chartMock.setOption).toHaveBeenLastCalledWith(expected, { notMerge: true });
    expect(option.dataZoom[0]).not.toHaveProperty('zoomOnMouseWheel');
  });

  it('keeps the native wheel default while shielding the renderer and cleans up on unmount', () => {
    vi.stubGlobal('navigator', { userAgent: 'browser-test' });
    vi.stubGlobal('ResizeObserver', class { disconnect() {} observe() {} });
    vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: () => '' }));
    const { unmount } = render(<EChart ariaLabel="滚动趋势" option={{ dataZoom: [{ type: 'inside' }] }} />);
    const node = screen.getByRole('img', { name: '滚动趋势' });
    const renderer = document.createElement('div');
    node.append(renderer);
    const rendererWheel = vi.fn((event: Event) => event.preventDefault());
    renderer.addEventListener('wheel', rendererWheel);
    const wheel = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 100 });
    renderer.dispatchEvent(wheel);
    expect(rendererWheel).not.toHaveBeenCalled();
    expect(wheel.defaultPrevented).toBe(false);
    unmount();
    renderer.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true }));
    expect(rendererWheel).toHaveBeenCalledTimes(1);
  });

  it('preserves map wheel interactions and follows resolved inside-zoom option changes', () => {
    vi.stubGlobal('navigator', { userAgent: 'browser-test' });
    vi.stubGlobal('ResizeObserver', class { disconnect() {} observe() {} });
    vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: () => '' }));
    const mapOption = { series: [{ type: 'map', roam: true }] };
    const { rerender } = render(<EChart ariaLabel="地图" option={mapOption} />);
    const renderer = document.createElement('div');
    screen.getByRole('img', { name: '地图' }).append(renderer);
    const rendererWheel = vi.fn();
    renderer.addEventListener('wheel', rendererWheel);
    const wheel = () => renderer.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true }));
    wheel();
    expect(rendererWheel).toHaveBeenCalledTimes(1);
    rerender(<EChart ariaLabel="地图" option={() => ({ dataZoom: [{ type: 'inside' }] })} />);
    wheel();
    expect(rendererWheel).toHaveBeenCalledTimes(1);
    rerender(<EChart ariaLabel="地图" option={() => mapOption} />);
    wheel();
    expect(rendererWheel).toHaveBeenCalledTimes(2);
  });

  it('updates the theme in place and preserves interaction state', async () => {
    vi.stubGlobal('navigator', { userAgent: 'browser-test' });
    vi.stubGlobal('ResizeObserver', class { disconnect() {} observe() {} });
    vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: () => '' }));
    const { getByRole, unmount } = render(<EChart ariaLabel="销量趋势" option={{ dataZoom: [{ end: 100, start: 50 }], series: [{ data: [1, 2], name: '销量', type: 'line' }] }} />);

    expect(getByRole('img', { name: '销量趋势' })).toHaveAttribute('data-chart-theme', 'cold-white-tech');
    expect(echartsMock.init).toHaveBeenCalledTimes(1);
    document.documentElement.dataset.theme = 'dark';

    await waitFor(() => expect(chartMock.setTheme).toHaveBeenCalledTimes(1));
    expect(echartsMock.init).toHaveBeenCalledTimes(1);
    expect(chartMock.dispose).not.toHaveBeenCalled();
    expect(chartMock.setOption).toHaveBeenLastCalledWith(expect.objectContaining({ dataZoom: [{ end: 80, start: 20 }] }), { notMerge: true });

    unmount();
    expect(chartMock.dispose).toHaveBeenCalledTimes(1);
  });

  it('offers accessible controls that adjust the visible data-zoom range', async () => {
    vi.stubGlobal('navigator', { userAgent: 'browser-test' });
    vi.stubGlobal('ResizeObserver', class { disconnect() {} observe() {} });
    vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: () => '' }));
    render(<EChart ariaLabel="销量趋势" option={{ dataZoom: [{ end: 80, start: 20 }], series: [] }} zoomControls />);

    fireEvent.click(screen.getByRole('button', { name: '放大时间范围' }));
    expect(chartMock.dispatchAction).toHaveBeenCalledWith(expect.objectContaining({ dataZoomIndex: 0, end: 74, start: 26, type: 'dataZoom' }));

    chartMock.getOption.mockReturnValueOnce({ dataZoom: [{ end: 80, start: 20 }], series: [] });
    fireEvent.click(screen.getByRole('button', { name: '缩小时间范围' }));
    expect(chartMock.dispatchAction).toHaveBeenCalledWith(expect.objectContaining({ dataZoomIndex: 0, end: 86, start: 14, type: 'dataZoom' }));
  });

  it('forwards chart pointer events to consumers', () => {
    vi.stubGlobal('navigator', { userAgent: 'browser-test' });
    vi.stubGlobal('ResizeObserver', class { disconnect() {} observe() {} });
    vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: () => '' }));
    const onAxisPointerUpdate = vi.fn();
    const onGlobalOut = vi.fn();
    const onMouseOut = vi.fn();
    const onMouseOver = vi.fn();
    render(<EChart ariaLabel="销量趋势" highlightedSeriesName="销量" onAxisPointerUpdate={onAxisPointerUpdate} onGlobalOut={onGlobalOut} onMouseOut={onMouseOut} onMouseOver={onMouseOver} option={{ series: [] }} />);

    expect(chartMock.dispatchAction).toHaveBeenCalledWith({ type: 'downplay' });
    expect(chartMock.dispatchAction).toHaveBeenCalledWith({ seriesName: '销量', type: 'highlight' });

    const listener = (event: string) => chartMock.on.mock.calls.find(([name]) => name === event)?.[1];
    expect(listener('updateAxisPointer')).toBeTypeOf('function');
    listener('updateAxisPointer')?.({ axesInfo: [{ axisDim: 'x', value: 3 }] });
    expect(onAxisPointerUpdate).toHaveBeenCalledWith({ axesInfo: [{ axisDim: 'x', value: 3 }] });
    listener('mouseover')?.({ componentType: 'series', dataIndex: 2, seriesName: '销量' });
    expect(onMouseOver).toHaveBeenCalledWith({ componentType: 'series', dataIndex: 2, seriesName: '销量' });
    listener('mouseout')?.({ componentType: 'series', dataIndex: 2, seriesName: '销量' });
    expect(onMouseOut).toHaveBeenCalledWith({ componentType: 'series', dataIndex: 2, seriesName: '销量' });
    listener('globalout')?.();
    expect(onGlobalOut).toHaveBeenCalledTimes(1);
  });
});
