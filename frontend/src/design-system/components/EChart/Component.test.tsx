import { fireEvent, render, screen, waitFor } from '@testing-library/react';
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
const echartsMock = vi.hoisted(() => ({ getInstanceByDom: vi.fn(() => chartMock), init: vi.fn(() => chartMock), use: vi.fn() }));

vi.mock('echarts/core', () => echartsMock);
vi.mock('echarts/charts', () => ({ BarChart: {}, LineChart: {}, MapChart: {} }));
vi.mock('echarts/components', () => ({ AriaComponent: {}, DataZoomComponent: {}, GridComponent: {}, LegendComponent: {}, TooltipComponent: {}, VisualMapComponent: {} }));
vi.mock('echarts/features', () => ({ LabelLayout: {} }));
vi.mock('echarts/renderers', () => ({ SVGRenderer: {} }));

describe('EChart theme lifecycle', () => {
  afterEach(() => {
    document.documentElement.removeAttribute('data-theme');
    vi.clearAllMocks();
    vi.unstubAllGlobals();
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
