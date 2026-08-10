import { render } from '@testing-library/react';
import { Bar, ComposedChart, XAxis, YAxis } from 'recharts';
import { describe, expect, it } from 'vitest';
import { trendTotalLabelCalloutLayout, trendTotalLabelStep } from './salesTrendPresentation';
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
  const labelStep = trendTotalLabelStep({ availableWidth, categoryCount: data.length, samples });
  const callout = labelStep > 1;
  const laneCount = callout ? Math.min(data.length, Math.max(4, Math.min(8, labelStep))) : 1;
  const displayStep = callout ? Math.ceil(labelStep / laneCount) : 1;
  const view = render(
    <ComposedChart data={data} height={460} width={availableWidth + 80}>
      <XAxis dataKey="periodStart" />
      <YAxis yAxisId="amount" />
      <Bar dataKey="amountCents" isAnimationActive={false} yAxisId="amount">
        <TrendTotalLabelList callout={callout} categoryCount={data.length} format={formatAmount} labelStep={displayStep} laneCount={laneCount} metric="amount" />
      </Bar>
    </ComposedChart>
  );
  const labels = Array.from(view.container.querySelectorAll('text')).filter((node) => /^¥[\d,]+\.\d{2}$/.test(node.textContent ?? ''));
  return { callout, data, displayStep, labels, laneCount, view };
}

describe('trend total labels never overlap', () => {
  it('keeps every bar labelled horizontally when slots are wide enough', () => {
    const { callout, data, labels } = renderChart(6, 820);
    expect(callout).toBe(false);
    expect(labels.length).toBe(data.length);
    expect(labels.every((node) => !(node.getAttribute('transform') ?? '').includes('rotate'))).toBe(true);
  });

  it('keeps crowded totals horizontal and connects staggered labels with leader lines', () => {
    const { callout, data, labels, view } = renderChart(31, 820);
    expect(callout).toBe(true);
    expect(labels.length).toBe(data.length);
    expect(labels.every((node) => !(node.getAttribute('transform') ?? '').includes('rotate'))).toBe(true);
    expect(labels.map((node) => node.getAttribute('y')).filter(Boolean).length).toBe(data.length);
    expect(new Set(labels.map((node) => node.getAttribute('y'))).size).toBeGreaterThanOrEqual(4);
    expect(view.container.querySelectorAll('.sales-volume__chart-total-leader')).toHaveLength(data.length);
  });

  it('adds enough staggered lanes for amount labels in a narrow chart', () => {
    const { laneCount } = renderChart(31, 420);
    expect(laneCount).toBeGreaterThan(4);
    const labelsByLane = new Map<number, number[]>();
    for (let index = 0; index < 31; index += 1) {
      const layout = trendTotalLabelCalloutLayout({ categoryCount: 31, displayStep: 1, index, laneCount, width: 8, x: index * (420 / 31), y: 300 });
      labelsByLane.set(layout.lane, [...(labelsByLane.get(layout.lane) ?? []), layout.labelX]);
    }
    expect(labelsByLane.size).toBe(laneCount);
    for (const laneLabels of labelsByLane.values()) {
      const xPositions = laneLabels.sort((left, right) => left - right);
      expect(xPositions.every((x, index) => index === 0 || x - xPositions[index - 1]! >= 80)).toBe(true);
    }
  });

  it('caps callout height and samples labels for a long day-level range', () => {
    const { data, displayStep, labels, laneCount } = renderChart(90, 320);
    expect(laneCount).toBe(8);
    expect(displayStep).toBeGreaterThan(1);
    expect(labels.length).toBeLessThan(data.length);
    expect(labels.length).toBe(Math.ceil(data.length / displayStep));
  });
});
