import { render } from '@testing-library/react';
import { Bar, ComposedChart, XAxis, YAxis } from 'recharts';
import { describe, expect, it } from 'vitest';
import { trendTotalLabelStep } from './salesTrendPresentation';
import { TrendTotalLabelList } from './trendTotalLabel';

function buildRows(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    periodStart: `2026-07-${String(index + 1).padStart(2, '0')}`,
    quantity: 900 + index * 17,
    amountCents: 1_000_000 + index * 12_345
  }));
}

const formatAmount = (value: number) => `¥${(value / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function renderChart(rowCount: number, availableWidth: number) {
  const data = buildRows(rowCount);
  const samples = data.map((row) => formatAmount(row.amountCents));
  const vertical = trendTotalLabelStep({ availableWidth, categoryCount: data.length, samples }) > 1;
  const view = render(
    <ComposedChart data={data} height={460} width={900}>
      <XAxis dataKey="periodStart" />
      <YAxis yAxisId="amount" />
      <Bar dataKey="amountCents" isAnimationActive={false} yAxisId="amount">
        <TrendTotalLabelList format={formatAmount} metric="amount" vertical={vertical} />
      </Bar>
    </ComposedChart>
  );
  const labels = Array.from(view.container.querySelectorAll('text')).filter((node) => /^¥[\d,]+\.\d{2}$/.test(node.textContent ?? ''));
  return { data, labels, vertical };
}

describe('trend total labels never overlap', () => {
  it('keeps every bar labelled horizontally when slots are wide enough', () => {
    const { data, labels, vertical } = renderChart(6, 820);
    expect(vertical).toBe(false);
    expect(labels.length).toBe(data.length);
    expect(labels.every((node) => !(node.getAttribute('transform') ?? '').includes('rotate'))).toBe(true);
  });

  it('rotates totals upright so every bar keeps a label in crowded charts', () => {
    const { data, labels, vertical } = renderChart(31, 820);
    expect(vertical).toBe(true);
    expect(labels.length).toBe(data.length);
    expect(labels.every((node) => (node.getAttribute('transform') ?? '').startsWith('rotate(-90'))).toBe(true);
  });
});
