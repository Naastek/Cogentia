import { render } from '@testing-library/react';
import { Bar, ComposedChart, LabelList, XAxis, YAxis } from 'recharts';
import { describe, expect, it } from 'vitest';
import { trendTotalLabelStep, trendTotalLabelText } from './salesTrendPresentation';

describe('trend total labels in a crowded chart', () => {
  it('renders only every Nth total label when slots are too narrow for the text', () => {
    const data = Array.from({ length: 31 }, (_, index) => ({
      periodStart: `2026-07-${String(index + 1).padStart(2, '0')}`,
      quantity: 900 + index * 17,
      amountCents: 1_000_000 + index * 12_345
    }));
    const formatAmount = (value: number) => `¥${(value / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    const samples = data.map((row) => formatAmount(row.amountCents));
    const step = trendTotalLabelStep({ availableWidth: 820, categoryCount: data.length, samples });
    expect(step).toBeGreaterThan(1);

    const view = render(
      <ComposedChart data={data} height={360} width={900}>
        <XAxis dataKey="periodStart" />
        <YAxis yAxisId="amount" />
        <Bar dataKey="amountCents" isAnimationActive={false} yAxisId="amount">
          <LabelList position="top" valueAccessor={(entry, index) => trendTotalLabelText(entry, index, step, formatAmount, 'amount')} />
        </Bar>
      </ComposedChart>
    );

    const totalLabels = Array.from(view.container.querySelectorAll('text'))
      .map((node) => node.textContent ?? '')
      .filter((text) => /^¥[\d,]+\.\d{2}$/.test(text));
    expect(totalLabels.length).toBe(Math.ceil(data.length / step));
    expect(totalLabels.length).toBeLessThan(data.length);
  });
});
