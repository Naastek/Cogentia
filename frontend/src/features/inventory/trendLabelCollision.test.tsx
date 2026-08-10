import { render } from '@testing-library/react';
import { Bar, ComposedChart, Line, XAxis, YAxis } from 'recharts';
import { describe, expect, it } from 'vitest';
import { trendTotalLabelCalloutLayout, trendTotalLabelCalloutSampleStep, trendTotalLabelCollisionIndices } from './salesTrendPresentation';
import { TrendTotalLabelList } from './trendTotalLabel';

function buildRows(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    periodStart: `2026-07-${String(index + 1).padStart(2, '0')}`,
    quantity: 900 + index * 17,
    amountCents: 1_000_000 + index * 12_345
  }));
}

const formatRoundedAmount = (value: number) => `¥${Math.round(value / 100).toLocaleString('zh-CN')}`;

function renderChart(rowCount: number, availableWidth: number) {
  const data = buildRows(rowCount);
  const samples = data.map((row) => formatRoundedAmount(row.amountCents));
  const collisionIndices = trendTotalLabelCollisionIndices({ availableHeight: 380, availableWidth, samples, values: data.map((row) => row.amountCents) });
  const laneCount = collisionIndices.length > 0 ? Math.min(8, Math.max(2, collisionIndices.length)) : 1;
  const sampleStep = trendTotalLabelCalloutSampleStep({ availableWidth, categoryCount: data.length, laneCount, samples });
  const calloutIndices = collisionIndices.filter((_, order) => order % sampleStep === 0);
  const view = render(
    <ComposedChart data={data} height={460} width={availableWidth + 80}>
      <XAxis dataKey="periodStart" />
      <YAxis yAxisId="amount" />
      <Bar dataKey="amountCents" isAnimationActive={false} yAxisId="amount">
        <TrendTotalLabelList calloutIndices={calloutIndices} categoryCount={data.length} collisionIndices={collisionIndices} format={formatRoundedAmount} laneCount={laneCount} metric="amount" />
      </Bar>
    </ComposedChart>
  );
  const labels = Array.from(view.container.querySelectorAll('text')).filter((node) => /^¥[\d,]+$/.test(node.textContent ?? ''));
  return { calloutIndices, collisionIndices, data, labels, laneCount, view };
}

describe('trend total labels never overlap', () => {
  it('reads the real total from a transparent line overlay and rounds it to whole yuan', () => {
    const data = buildRows(3);
    const view = render(
      <ComposedChart data={data} height={460} width={900}>
        <XAxis dataKey="periodStart" />
        <YAxis yAxisId="amount" />
        <Line dataKey="amountCents" dot={false} isAnimationActive={false} stroke="transparent" yAxisId="amount">
          <TrendTotalLabelList calloutIndices={[1]} categoryCount={data.length} collisionIndices={[1]} format={formatRoundedAmount} laneCount={4} metric="amount" />
        </Line>
      </ComposedChart>
    );
    const labels = Array.from(view.container.querySelectorAll('text')).map((node) => node.textContent).filter((text) => text?.startsWith('¥'));
    expect(labels).toEqual(data.map((row) => formatRoundedAmount(row.amountCents)));
  });

  it('keeps every bar labelled horizontally when slots are wide enough', () => {
    const { calloutIndices, data, labels } = renderChart(6, 820);
    expect(calloutIndices).toEqual([]);
    expect(labels.length).toBe(data.length);
    expect(labels.every((node) => !(node.getAttribute('transform') ?? '').includes('rotate'))).toBe(true);
  });

  it('keeps crowded totals horizontal and connects staggered labels with leader lines', () => {
    const { calloutIndices, data, labels, view } = renderChart(31, 820);
    expect(calloutIndices.length).toBeGreaterThan(0);
    expect(labels.length).toBe(data.length);
    expect(labels.every((node) => !(node.getAttribute('transform') ?? '').includes('rotate'))).toBe(true);
    expect(labels.map((node) => node.getAttribute('y')).filter(Boolean).length).toBe(data.length);
    expect(view.container.querySelectorAll('.sales-volume__chart-total-leader')).toHaveLength(calloutIndices.length);
    expect(calloutIndices.length).toBeLessThan(data.length);
  });

  it('adds enough staggered lanes for amount labels in a narrow chart', () => {
    const { calloutIndices, laneCount } = renderChart(31, 420);
    expect(laneCount).toBeGreaterThan(1);
    const labelsByLane = new Map<number, number[]>();
    for (const [calloutOrder, index] of calloutIndices.entries()) {
      const layout = trendTotalLabelCalloutLayout({ calloutOrder, categoryCount: 31, displayStep: 1, index, laneCount, width: 8, x: index * (420 / 31), y: 300 });
      labelsByLane.set(layout.lane, [...(labelsByLane.get(layout.lane) ?? []), layout.labelX]);
    }
    expect(labelsByLane.size).toBe(laneCount);
    for (const laneLabels of labelsByLane.values()) {
      const xPositions = laneLabels.sort((left, right) => left - right);
      expect(xPositions.every((x, index) => index === 0 || x - xPositions[index - 1]! >= 80)).toBe(true);
    }
  });

  it('caps callout height while preserving all totals for a long day-level range', () => {
    const { calloutIndices, collisionIndices, data, labels, laneCount } = renderChart(90, 320);
    expect(laneCount).toBe(8);
    expect(calloutIndices.length).toBeLessThan(collisionIndices.length);
    expect(labels.length).toBe(data.length - collisionIndices.length + calloutIndices.length);
  });

  it('keeps direct labels without leaders when neighboring bars differ enough in height', () => {
    const values = [18_000, 9_000, 17_500, 8_500].map((yuan) => yuan * 100);
    const samples = values.map(formatRoundedAmount);
    expect(trendTotalLabelCollisionIndices({ availableHeight: 380, availableWidth: 280, samples, values })).toEqual([]);
  });

  it('moves the first callout at least one text line above a direct label', () => {
    const layout = trendTotalLabelCalloutLayout({ calloutOrder: 0, categoryCount: 2, displayStep: 1, index: 1, laneCount: 2, width: 20, x: 20, y: 100 });
    expect(94 - layout.labelY).toBeGreaterThanOrEqual(18);
  });
});
