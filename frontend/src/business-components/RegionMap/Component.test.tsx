import { render, screen, waitFor } from '@testing-library/react';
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
  });
});
