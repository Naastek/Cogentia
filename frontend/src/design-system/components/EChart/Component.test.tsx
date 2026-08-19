import { render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EChart } from './Component';

const chartMock = vi.hoisted(() => ({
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
});
