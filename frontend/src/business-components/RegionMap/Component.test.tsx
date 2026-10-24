import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ChartTheme } from '@ds';
import { RegionMap } from './Component';

const chartCapture = vi.hoisted(() => ({ option: undefined as unknown }));

vi.mock('@ds', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@ds')>();
  return {
    ...actual,
    EChart: ({ ariaLabel, option }: { ariaLabel: string; option: unknown }) => {
      chartCapture.option = option;
      return <div aria-label={ariaLabel} role="img" />;
    },
    registerChartMap: vi.fn()
  };
});

const chartTheme: ChartTheme = {
  accent: '#0891b2',
  axis: '#c8d8e5',
  background: '#fff',
  border: '#ddd',
  brand: '#123',
  categorical: ['#123'],
  fontFamily: 'sans-serif',
  gridline: '#e8f0f6',
  numericFontFamily: 'sans-serif',
  palette: ['#111', '#222', '#333', '#444', '#555', '#666', '#777', '#888'],
  surface: '#fff',
  text: '#111',
  textMuted: '#555',
  textSubtle: '#777',
  tooltipBorder: '#b8d2e3',
  tooltipShadow: 'rgba(23, 109, 148, 0.16)',
  tooltipText: '#111'
};

describe('RegionMap', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    chartCapture.option = undefined;
  });

  it('binds map regions to the full_name property used by every geo level', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      json: () => Promise.resolve({
        features: [{ geometry: {}, properties: { full_name: '北京市', gb: '156110000' }, type: 'Feature' }],
        type: 'FeatureCollection'
      }),
      ok: true
    }));

    render(<RegionMap groups={[{ code: '11', name: '北京市', quantity: 12, recordCount: 3 }]} level="province" metric="quantity" onSelect={vi.fn()} />);

    await screen.findByRole('img', { name: '省级销售地域分布图' });
    await waitFor(() => expect(chartCapture.option).toBeTypeOf('function'));
    const optionFactory = chartCapture.option as (theme: ChartTheme) => { series: Array<Record<string, unknown>> };
    const option = optionFactory(chartTheme);

    expect(option.series[0]?.nameProperty).toBe('full_name');
    expect((option.series[0]?.label as { fontSize: number; show: boolean }).fontSize).toBeGreaterThanOrEqual(12);
    expect((option.series[0]?.label as { fontSize: number; show: boolean }).show).toBe(true);
  });
  it.each([
    ['city', '11', '/geo/chn-level-2/11.json', '156110000'],
    ['district', '1101', '/geo/chn-level-3/1101.json', '156110101'],
    ['city', '71', '/geo/chn-level-2/71.json', '156710100'],
    ['district', '710100', '/geo/chn-level-3/7101.json', '156710101'],
    ['district', undefined, '/geo/chn-level-3.json', '156330102']
  ] as const)('loads %s/%s geometry from its scoped resource', async (level, parentCode, expectedUrl, gb) => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ type: 'FeatureCollection', features: [{ type: 'Feature', geometry: {}, properties: { gb, full_name: '验收地区' } }] }) });
    vi.stubGlobal('fetch', fetchMock);
    render(<RegionMap groups={[]} level={level} parentCode={parentCode} metric="quantity" onSelect={vi.fn()} />);
    await screen.findByText('验收地区：0');
    expect(fetchMock).toHaveBeenCalledWith(expectedUrl, expect.objectContaining({ signal: expect.any(AbortSignal) }));
  });

  it('aborts obsolete requests, skips their bodies, and never renders the prior parent after switching', async () => {
    const pending: Array<{ resolve: (value: unknown) => void; signal: AbortSignal }> = [];
    vi.stubGlobal('fetch', vi.fn((_url, options) => new Promise(resolve => pending.push({ resolve, signal: options.signal }))));
    const props = { groups: [], level: 'district' as const, metric: 'quantity' as const, onSelect: vi.fn() };
    const { rerender, unmount } = render(<RegionMap {...props} parentCode="3301" />);
    rerender(<RegionMap {...props} parentCode="3302" />);
    expect(pending).toHaveLength(2);
    expect(pending[0].signal.aborted).toBe(true);
    const obsoleteBody = vi.fn(async () => ({ features: [] }));
    await act(async () => { pending[0].resolve({ ok: true, json: obsoleteBody }); });
    expect(obsoleteBody).not.toHaveBeenCalled();
    await act(async () => { pending[1].resolve({ ok: true, json: async () => ({ type: 'FeatureCollection', features: [{ type: 'Feature', geometry: {}, properties: { gb: '156330203', full_name: '新地区' } }] }) }); });
    await screen.findByText('新地区：0');
    rerender(<RegionMap {...props} parentCode="3301" />);
    expect(screen.queryByText('新地区：0')).not.toBeInTheDocument();
    unmount();
    expect(pending[2].signal.aborted).toBe(true);
  });

  it('falls back to the original national resource when a shard is missing', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce({ ok: false, status: 404 }).mockResolvedValueOnce({ ok: true, json: async () => ({ type: 'FeatureCollection', features: [
      { type: 'Feature', geometry: {}, properties: { gb: '156330102', full_name: '杭州地区' } },
      { type: 'Feature', geometry: {}, properties: { gb: '156330203', full_name: '宁波地区' } }
    ] }) });
    vi.stubGlobal('fetch', fetchMock);
    render(<RegionMap groups={[]} level="district" parentCode="3301" metric="quantity" onSelect={vi.fn()} />);
    await screen.findByText('杭州地区：0');
    expect(screen.queryByText('宁波地区：0')).not.toBeInTheDocument();
    expect(fetchMock.mock.calls.map(call => call[0])).toEqual(['/geo/chn-level-3/3301.json', '/geo/chn-level-3.json']);
  });

  it('ignores an obsolete body that finishes parsing after a newer region', async () => {
    let resolveBody!: (value: unknown) => void;
    const oldBody = vi.fn(() => new Promise(resolve => { resolveBody = resolve; }));
    const fetchMock = vi.fn().mockResolvedValueOnce({ ok: true, json: oldBody }).mockResolvedValueOnce({ ok: true, json: async () => ({ type: 'FeatureCollection', features: [] }) });
    vi.stubGlobal('fetch', fetchMock);
    const props = { groups: [], level: 'district' as const, metric: 'quantity' as const, onSelect: vi.fn() };
    const { rerender } = render(<RegionMap {...props} parentCode="3301" />);
    await waitFor(() => expect(oldBody).toHaveBeenCalled());
    rerender(<RegionMap {...props} parentCode="3302" />);
    await screen.findByRole('img', { name: '区县级销售地域分布图' });
    await act(async () => resolveBody({ type: 'FeatureCollection', features: [{ type: 'Feature', geometry: {}, properties: { gb: '156330203', full_name: '过期几何' } }] }));
    expect(screen.queryByText('过期几何：0')).not.toBeInTheDocument();
  });

  it('shows a failed request separately from a successful empty collection without hiding server errors behind fallback', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 500 });
    vi.stubGlobal('fetch', fetchMock);
    render(<RegionMap groups={[]} level="district" parentCode="3301" metric="quantity" onSelect={vi.fn()} />);
    await screen.findByText('地图边界数据未能加载，排行和明细表仍可正常使用。');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('img', { name: '区县级销售地域分布图' })).not.toBeInTheDocument();
  });

});
