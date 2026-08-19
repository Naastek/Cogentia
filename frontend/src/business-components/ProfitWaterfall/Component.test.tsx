import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ChartTheme } from '@ds';
import { ProfitWaterfall } from './Component';

const chartCapture = vi.hoisted(() => ({ option: undefined as unknown }));

vi.mock('@ds', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@ds')>();
  return {
    ...actual,
    EChart: ({ ariaLabel, option }: { ariaLabel: string; option: unknown }) => {
      chartCapture.option = option;
      return <div aria-label={ariaLabel} role="img" />;
    }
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

describe('ProfitWaterfall', () => {
  it('uses one concise loading label before rendering the skeleton', () => {
    render(<ProfitWaterfall loading steps={[]} />);

    expect(screen.getByRole('region', { name: '正在加载利润瀑布' })).toBeInTheDocument();
    expect(screen.queryByText('正在汇总收入、成本与费用归因。')).not.toBeInTheDocument();
  });

  it('excludes the raw helper amounts from tooltips when profit values are masked', () => {
    render(<ProfitWaterfall sensitive steps={[
      { key: 'revenue', label: '收入', type: 'total', value: 1000 },
      { key: 'cost', label: '成本', type: 'decrease', value: 400 }
    ]} />);

    const optionFactory = chartCapture.option as (theme: ChartTheme) => { series: Array<Record<string, unknown>> };
    const option = optionFactory(chartTheme);

    expect(option.series[0]?.tooltip).toEqual({ show: false });
    expect(screen.getByRole('img', { name: '利润构成瀑布图' })).toBeInTheDocument();
  });
});
